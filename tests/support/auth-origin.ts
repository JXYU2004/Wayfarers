export const authPort = Number(process.env.WAYFARERS_AUTH_PORT ?? "3001");
if (!Number.isInteger(authPort) || authPort < 1 || authPort > 65535)
  throw new Error("WAYFARERS_AUTH_PORT must be a valid local TCP port");

export const authOrigin = `http://127.0.0.1:${authPort}`;
