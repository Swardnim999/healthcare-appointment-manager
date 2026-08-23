import app from "./app.js";
import { startBackgroundJobs } from "./jobs/reminders.js";
import { validateEnv } from "./config/env.js";
import { registerShutdownHandlers } from "./utils/shutdown.js";

// 1. Validate environment configuration
validateEnv();

// 2. Start HTTP server
const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
  startBackgroundJobs();
});

// 3. Register production shutdown handlers
registerShutdownHandlers(server);
