// frontend/src/services/websocket.ts
/**
 * WebSocket service for real-time job status updates.
 * Uses event-based pattern with on/off methods.
 */

type EventType = 'status_update' | 'progress_update' | 'connected' | 'disconnected' | 'error';
type EventCallback = (data: any) => void;

class WebSocketService {
  private socket: WebSocket | null = null;
  private jobId: string | null = null;
  private eventListeners: Map<EventType, Set<EventCallback>> = new Map();
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;
  private reconnectTimeout: NodeJS.Timeout | null = null;
  private heartbeatInterval: NodeJS.Timeout | null = null;

  constructor() {
    // Initialize event listener maps
    this.eventListeners.set('status_update', new Set());
    this.eventListeners.set('progress_update', new Set());
    this.eventListeners.set('connected', new Set());
    this.eventListeners.set('disconnected', new Set());
    this.eventListeners.set('error', new Set());
  }

  /**
   * Get the WebSocket URL for a job
   */
  private getWebSocketUrl(jobId: string): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = process.env.REACT_APP_WS_HOST || 'localhost:8000';
    return `${protocol}//${host}/ws/tasks/${jobId}`;
  }

  /**
   * Connect to WebSocket for a specific job
   */
  connect(jobId: string): void {
    // Don't reconnect if already connected to the same job
    if (this.socket?.readyState === WebSocket.OPEN && this.jobId === jobId) {
      return;
    }

    // Disconnect existing connection if connecting to a different job
    if (this.socket && this.jobId !== jobId) {
      this.disconnect();
    }

    this.jobId = jobId;
    const url = this.getWebSocketUrl(jobId);
    console.log(`[WebSocket] Connecting to ${url}`);

    try {
      this.socket = new WebSocket(url);

      this.socket.onopen = () => {
        console.log(`[WebSocket] Connected to job ${jobId}`);
        this.reconnectAttempts = 0;
        this.startHeartbeat();
        this.emit('connected', { jobId });
      };

      this.socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          console.log('[WebSocket] Received:', data);
          
          // Map message types to events
          if (data.type === 'job_update') {
            // Emit status update
            this.emit('status_update', {
              status: data.status,
              message: data.message,
              progress: data.progress,
              result: data.result,
              error: data.error
            });
            
            // Also emit progress update if progress is included
            if (data.progress !== undefined) {
              this.emit('progress_update', { progress: data.progress });
            }
          } else if (data.type === 'connected') {
            this.emit('connected', data);
          } else if (data.type === 'heartbeat' || data.type === 'pong') {
            // Heartbeat received, connection is alive
          }
        } catch (err) {
          console.error('[WebSocket] Failed to parse message:', event.data, err);
        }
      };

      this.socket.onerror = (error) => {
        console.error('[WebSocket] Error:', error);
        this.emit('error', { error });
      };

      this.socket.onclose = (event) => {
        console.log(`[WebSocket] Closed: code=${event.code}, reason=${event.reason}`);
        this.stopHeartbeat();
        this.emit('disconnected', { code: event.code, reason: event.reason });
        
        // Only reconnect if not a clean close
        if (event.code !== 1000 && this.reconnectAttempts < this.maxReconnectAttempts) {
          this.scheduleReconnect();
        }
      };
    } catch (err) {
      console.error('[WebSocket] Connection error:', err);
      this.emit('error', { error: err });
      this.scheduleReconnect();
    }
  }

  /**
   * Register an event listener
   */
  on(event: EventType, callback: EventCallback): void {
    const listeners = this.eventListeners.get(event);
    if (listeners) {
      listeners.add(callback);
    }
  }

  /**
   * Remove an event listener
   */
  off(event: EventType, callback: EventCallback): void {
    const listeners = this.eventListeners.get(event);
    if (listeners) {
      listeners.delete(callback);
    }
  }

  /**
   * Emit an event to all listeners
   */
  private emit(event: EventType, data: any): void {
    const listeners = this.eventListeners.get(event);
    if (listeners) {
      listeners.forEach((callback) => {
        try {
          callback(data);
        } catch (err) {
          console.error(`[WebSocket] Error in ${event} callback:`, err);
        }
      });
    }
  }

  /**
   * Schedule a reconnection attempt
   */
  private scheduleReconnect(): void {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }

    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
    this.reconnectAttempts++;

    console.log(`[WebSocket] Scheduling reconnect attempt ${this.reconnectAttempts} in ${delay}ms`);

    this.reconnectTimeout = setTimeout(() => {
      if (this.jobId) {
        this.connect(this.jobId);
      }
    }, delay);
  }

  /**
   * Start heartbeat to keep connection alive
   */
  private startHeartbeat(): void {
    this.stopHeartbeat();
    
    this.heartbeatInterval = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ type: 'ping' }));
      }
    }, 25000);
  }

  /**
   * Stop heartbeat
   */
  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  /**
   * Disconnect from WebSocket
   */
  disconnect(): void {
    console.log('[WebSocket] Disconnecting');
    
    this.stopHeartbeat();
    
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    if (this.socket) {
      this.socket.close(1000, 'Client disconnect');
      this.socket = null;
    }

    this.jobId = null;
    this.reconnectAttempts = 0;
  }

  /**
   * Check if connected
   */
  isConnected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  /**
   * Send a message
   */
  send(data: any): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(data));
    } else {
      console.warn('[WebSocket] Cannot send - not connected');
    }
  }
}

// Export singleton instance
const websocket = new WebSocketService();
export default websocket;

// Also export the class for testing
export { WebSocketService };
