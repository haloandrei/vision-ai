import { createApp } from "./app.ts";

const port = Number(process.env.PORT ?? 3344);

async function start() {
  const app = await createApp();
  app.listen(port, "0.0.0.0", () => {
    console.log(`Vision AI service listening on port ${port}`);
  });
}

start().catch((error) => {
  console.error("Failed to start Vision AI service:", error);
  process.exit(1);
});
