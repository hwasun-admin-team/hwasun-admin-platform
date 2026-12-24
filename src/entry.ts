import { prepareSignupConfirmation } from "./signup-link";

// Consume the one-time fragment before loading the workspace or its persistent Auth client.
await prepareSignupConfirmation();
await import("./main");
