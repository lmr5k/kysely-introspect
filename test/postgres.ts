import { execFileSync } from "node:child_process";
import { setTimeout } from "node:timers/promises";

const IMAGE = "pgvector/pgvector:0.8.3-pg18-bookworm";
const MAX_LIFETIME_SECONDS = 300;
const STARTUP_TIMEOUT_MS = 60_000;

function docker(...args: string[]): string {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

async function waitUntilReady(id: string): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  for (;;) {
    try {
      // While initializing, the server only listens on its Unix socket.
      execFileSync("docker", ["exec", id, "pg_isready", "-h", "127.0.0.1"], {
        stdio: "pipe",
      });
      return;
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
      await setTimeout(100);
    }
  }
}

/**
 * Starts a disposable PostgreSQL container on a free port. It ends by itself
 * after a few minutes in case the test process dies before calling `stop`.
 */
export async function startPostgres() {
  const id = docker(
    ...["run", "--detach", "--rm", "--publish", "127.0.0.1::5432"],
    ...["--env", "POSTGRES_PASSWORD=postgres", IMAGE],
    ...["timeout", `${MAX_LIFETIME_SECONDS}`, "docker-entrypoint.sh"],
    "postgres",
  );
  const stop = () => docker("rm", "--force", "--volumes", id);
  try {
    await waitUntilReady(id);
    const connection = {
      host: "127.0.0.1",
      port: Number(docker("port", id, "5432").split(":").at(-1)),
      database: "postgres",
      user: "postgres",
      password: "postgres",
    };
    return { connection, stop };
  } catch (error) {
    stop();
    throw error;
  }
}
