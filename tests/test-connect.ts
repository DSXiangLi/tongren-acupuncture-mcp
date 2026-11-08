import { createServer } from "../server/server.ts";

async function test() {
  const s = createServer() as any;
  console.log("Before connect - tools:", Object.keys(s._registeredTools).length);
  console.log("Init flag:", s._toolHandlersInitialized);

  // Simulate connect with a mock transport
  await s.connect({
    sessionIdGenerator: undefined,
    start: async () => {},
    close: async () => {},
    send: async () => {},
  } as any);

  console.log("After connect - tools:", Object.keys(s._registeredTools).length);
  console.log("Init flag:", s._toolHandlersInitialized);
}

test().catch(console.error);
