import express from "express";
import { Request, Response, NextFunction } from "express";
import postgres from "postgres";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import { config } from "./config.js";
import { createUser, deleteAllUsers } from "./db/queries/users.js";
import { createChirp, getAllChirps, getChirpById } from "./db/queries/chirps.js";

const migrationClient = postgres(config.db.url, { max: 1 });
await migrate(drizzle(migrationClient), config.db.migrationConfig);
migrationClient.end();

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
      const user = await createUser({ email: parsed.email });
      res.status(201).json(user);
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
        userId: parsed.userId,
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