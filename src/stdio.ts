#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";
import { setStdioClient } from "./auth.js";

serveStdio(() => {
  const server = createServer();
  server.server.oninitialized = () => setStdioClient(server.server.getClientVersion()?.name);
  return server;
});
