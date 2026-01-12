// frontend/src/services/index.ts
// Export all services from a single entry point
export { default as api, mockApi, pipelineApi } from './api';
export { default as websocket, WebSocketService } from './websocket';
export { validators } from './validation';
export { authService } from './auth';
