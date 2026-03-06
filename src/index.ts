import express from "express";
import { Request, Response, NextFunction } from "express";
import postgres from "postgres";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import { config } from "./config.js";
import { createUser, deleteAllUsers, getUserByEmail, updateUser, upgradeUserToChirpyRed } from "./db/queries/users.js";
import { createChirp, getAllChirps, getChirpById, deleteChirp } from "./db/queries/chirps.js";
import { createRefreshToken, getUserFromRefreshToken, revokeRefreshToken } from "./db/queries/refreshTokens.js";
import { hashPassword, checkPasswordHash, makeJWT, validateJWT, getBearerToken, makeRefreshToken, getAPIKey } from "./auth.js";

const migrationClient = postgres(config.db.url, { max: 1 });
await migrate(drizzle(migrationClient), config.db.migrationConfig);
migrationClient.end();

// Type Definitions
type UserResponse = Omit<Awaited<ReturnType<typeof createUser>>, "hashedPassword">;

// Custom Error Classes
class BadRequestError extends Error {
  constructor(message: string) {
    super(message);
  }
}

class UnauthorizedError extends Error {
  constructor(message: string) {
    super(message);
  }
}

class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
  }
}

class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
  }
}

const app = express();
const PORT = 8080;

const middlewareLogResponses = (req: Request, res: Response, next: NextFunction) => {
  res.on("finish", () => {
    const statusCode = res.statusCode;
    if (statusCode < 200 || statusCode >= 300) {
      console.log(`[NON-OK] ${req.method} ${req.url} - Status: ${statusCode}`);
    }
  });
  next();
};

const middlewareMetricsInc = (req: Request, res: Response, next: NextFunction) => {
  config.api.fileserverHits++;
  next();
};

const handlerReadiness = (req: Request, res: Response) => {
  res.set("Content-Type", "text/plain; charset=utf-8");
  res.send("OK");
};


const handlerAdminMetrics = (req: Request, res: Response) => {
  res.set("Content-Type", "text/html; charset=utf-8");
  res.send(`
<html>
  <body>
    <h1>Welcome, Chirpy Admin</h1>
    <p>Chirpy has been visited ${config.api.fileserverHits} times!</p>
  </body>
</html>
`);
};

const handlerAdminReset = async (req: Request, res: Response, next: NextFunction) => {
  if (config.api.platform !== "dev") {
    return res.status(403).json({ error: "Forbidden" });
  }
  try {
    config.api.fileserverHits = 0;
    await deleteAllUsers();
    res.set("Content-Type", "text/plain; charset=utf-8");
    res.send("OK");
  } catch (e) {
    next(e);
  }
};

app.use(middlewareLogResponses);
app.get("/api/healthz", handlerReadiness);
app.get("/admin/metrics", handlerAdminMetrics);
app.post("/admin/reset", handlerAdminReset);
app.use("/app", middlewareMetricsInc, express.static("./src/app"));

app.post("/api/users", (req: Request, res: Response, next: NextFunction) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", async () => {
    try {
      const parsed = JSON.parse(body);
      const hashedPwd = await hashPassword(parsed.password);
      const user = await createUser({ email: parsed.email, hashedPassword: hashedPwd });
      if (!user) {
        throw new BadRequestError("User creation failed");
      }
      const { hashedPassword, ...userResponse } = user;
      res.status(201).json(userResponse);
    } catch (e) {
      next(e);
    }
  });
});

app.put("/api/users", (req: Request, res: Response, next: NextFunction) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", async () => {
    try {
      // Validate JWT from Authorization header
      let token: string;
      let userId: string;
      try {
        token = getBearerToken(req);
        userId = validateJWT(token, config.api.jwtSecret);
      } catch (e) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const parsed = JSON.parse(body);
      const hashedPwd = await hashPassword(parsed.password);
      const user = await updateUser(userId, { email: parsed.email, hashedPassword: hashedPwd });
      if (!user) {
        throw new BadRequestError("User update failed");
      }
      const { hashedPassword, ...userResponse } = user;
      res.status(200).json(userResponse);
    } catch (e) {
      next(e);
    }
  });
});

app.post("/api/login", (req: Request, res: Response, next: NextFunction) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", async () => {
    try {
      const parsed = JSON.parse(body);
      const user = await getUserByEmail(parsed.email);
      if (!user) {
        return res.status(401).json({ error: "incorrect email or password" });
      }
      const isPasswordValid = await checkPasswordHash(parsed.password, user.hashedPassword);
      if (!isPasswordValid) {
        return res.status(401).json({ error: "incorrect email or password" });
      }
      
      // Access token expires in 1 hour
      const accessToken = makeJWT(user.id, 3600, config.api.jwtSecret);
      
      // Refresh token expires in 60 days
      const refreshTokenString = makeRefreshToken();
      const expiresAt = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000); // 60 days
      await createRefreshToken(refreshTokenString, user.id, expiresAt);
      
      const { hashedPassword, ...userResponse } = user;
      res.status(200).json({ ...userResponse, token: accessToken, refreshToken: refreshTokenString });
    } catch (e) {
      next(e);
    }
  });
});

app.post("/api/refresh", (req: Request, res: Response, next: NextFunction) => {
  try {
    const refreshTokenString = getBearerToken(req);
    
    // Validate refresh token exists and is not expired/revoked
    (async () => {
      try {
        const user = await getUserFromRefreshToken(refreshTokenString);
        if (!user) {
          return res.status(401).json({ error: "Invalid or expired refresh token" });
        }
        
        // Generate new access token
        const accessToken = makeJWT(user.id, 3600, config.api.jwtSecret);
        res.status(200).json({ token: accessToken });
      } catch (e) {
        next(e);
      }
    })();
  } catch (e) {
    next(e);
  }
});

app.post("/api/revoke", (req: Request, res: Response, next: NextFunction) => {
  try {
    const refreshTokenString = getBearerToken(req);
    
    (async () => {
      try {
        await revokeRefreshToken(refreshTokenString);
        res.status(204).send();
      } catch (e) {
        next(e);
      }
    })();
  } catch (e) {
    next(e);
  }
});

app.post("/api/polka/webhooks", (req: Request, res: Response, next: NextFunction) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", async () => {
    try {
      // Validate API key
      let apiKey: string;
      try {
        apiKey = getAPIKey(req);
      } catch (e) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      
      if (apiKey !== config.api.polkaKey) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      
      const parsed = JSON.parse(body);
      
      // If event is not "user.upgraded", return 204 without doing anything
      if (parsed.event !== "user.upgraded") {
        return res.status(204).send();
      }
      
      // Extract userId from the data object
      const userId = parsed.data?.userId;
      if (!userId) {
        return res.status(204).send();
      }
      
      // Upgrade the user to Chirpy Red
      const user = await upgradeUserToChirpyRed(userId);
      
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      
      res.status(204).send();
    } catch (e) {
      next(e);
    }
  });
});

app.post("/api/chirps", (req: Request, res: Response, next: NextFunction) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", async () => {
    try {
      // Validate JWT from Authorization header
      let token: string;
      let userId: string;
      try {
        token = getBearerToken(req);
        userId = validateJWT(token, config.api.jwtSecret);
      } catch (e) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      
      const parsed = JSON.parse(body);
      if (typeof parsed.body !== "string") {
        res.status(400).header("Content-Type", "application/json").send(JSON.stringify({ error: "Something went wrong" }));
        return;
      }
      if (parsed.body.length > 140) {
        throw new BadRequestError("Chirp is too long. Max length is 140");
      }

      const profaneWords = ["kerfuffle", "sharbert", "fornax"];
      const chirpWords = parsed.body.split(" ");
      const cleanedWords = chirpWords.map((word: string) => {
        if (profaneWords.includes(word.toLowerCase())) {
          return "****";
        }
        return word;
      });
      const cleanedBody = cleanedWords.join(" ");

      const chirp = await createChirp({
        body: cleanedBody,
        userId: userId,
      });

      res.status(201).json(chirp);
    } catch (e) {
      next(e);
    }
  });
});

app.get("/api/chirps", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const chirps = await getAllChirps();
    res.status(200).json(chirps);
  } catch (e) {
    next(e);
  }
});

app.get("/api/chirps/:chirpId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const chirpId = req.params.chirpId as string;
    const chirp = await getChirpById(chirpId);
    if (!chirp) {
      return res.status(404).json({ error: "Chirp not found" });
    }
    res.status(200).json(chirp);
  } catch (e) {
    next(e);
  }
});

app.delete("/api/chirps/:chirpId", (req: Request, res: Response, next: NextFunction) => {
  try {
    // Validate JWT from Authorization header
    let token: string;
    let userId: string;
    try {
      token = getBearerToken(req);
      userId = validateJWT(token, config.api.jwtSecret);
    } catch (e) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    (async () => {
      try {
        const chirpId = req.params.chirpId as string;
        const chirp = await getChirpById(chirpId);
        if (!chirp) {
          return res.status(404).json({ error: "Chirp not found" });
        }
        
        // Check if the user is the author of the chirp
        if (chirp.userId !== userId) {
          return res.status(403).json({ error: "Forbidden" });
        }
        
        // Delete the chirp
        await deleteChirp(chirpId);
        res.status(204).send();
      } catch (e) {
        next(e);
      }
    })();
  } catch (e) {
    next(e);
  }
});

const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (err instanceof BadRequestError) {
    res.status(400).json({ error: err.message });
  } else if (err instanceof UnauthorizedError) {
    res.status(401).json({ error: err.message });
  } else if (err instanceof ForbiddenError) {
    res.status(403).json({ error: err.message });
  } else if (err instanceof NotFoundError) {
    res.status(404).json({ error: err.message });
  } else {
    console.log(err.message);
    res.status(500).json({
      error: "Something went wrong on our end",
    });
  }
};

app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`Server is running at http://localhost:${PORT}`);
});