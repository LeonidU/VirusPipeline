// frontend/src/services/websocket.ts
/**
 * WebSocket service for real-time job status updates.
 * Auto-detects server address from browser URL — works on any host.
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
    this.eventListeners.set('status_update', new Set());
    this.eventListeners.set('progress_update', new Set());
    this.eventListeners.set('connected', new Set());
    this.eventListeners.set('disconnected', new Set());
    this.eventListeners.set('error', new Set());
  }

  /**
   * Get the WebSocket URL for a job.
   * Uses the current page's host — nginx proxies /ws to the backend.
   */
  private getWebSocketUrl(jobId: string): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host; // includes port if non-standard
    return `${protocol}//${host}/ws/tasks/${jobId}`;
  }

  connect(jobId: string): void {
    if (this.socket?.readyState === WebSocket.OPEN && this.jobId === jobId) {
      return;
    }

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
          
          if (data.type === 'job_update') {
            this.emit('status_update', {
              status: data.status,
              message: data.message,
              progress: data.progress,
              result: data.result,
              error: data.error
            });
            
            if (data.progress !== undefined) {
              this.emit('progress_update', { progress: data.progress });
            }
          } else if (data.type === 'connected') {
            this.emit('connected', data);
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

  on(event: EventType, callback: EventCallback): void {
    this.eventListeners.get(event)?.add(callback);
  }

  off(event: EventType, callback: EventCallback): void {
    this.eventListeners.get(event)?.delete(callback);
  }

  private emit(event: EventType, data: any): void {
    this.eventListeners.get(event)?.forEach((callback) => {
      try { callback(data); } catch (err) {
        console.error(`[WebSocket] Error in ${event} callback:`, err);
      }
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }

    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
    this.reconnectAttempts++;

    console.log(`[WebSocket] Reconnect attempt ${this.reconnectAttempts} in ${delay}ms`);

    this.reconnectTimeout = setTimeout(() => {
      if (this.jobId) {
        this.connect(this.jobId);
      }
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatInterval = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ type: 'ping' }));
      }
    }, 25000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  disconnect(): void {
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

  isConnected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  send(data: any): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(data));
    }
  }
}

const websocket = new WebSocketService();
export default websocket;
export { WebSocketService };
