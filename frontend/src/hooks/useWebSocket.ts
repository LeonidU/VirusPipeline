// frontend/src/hooks/useWebSocket.ts
import { useEffect, useState, useCallback, useRef } from 'react';

interface WebSocketMessage {
  type: string;
  data?: any;
  job_id?: string;
  timestamp?: string;
}

/**
 * Build WebSocket URL from current browser location.
 * Nginx proxies /ws to backend, so this works on any host.
 */
function getDefaultWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export const useWebSocket = (url?: string) => {
  const wsUrl = url || getDefaultWsUrl();
  const [isConnected, setIsConnected] = useState(false);
  const [lastMessage, setLastMessage] = useState<WebSocketMessage | null>(null);
  const ws = useRef<WebSocket | null>(null);
  const reconnectTimeout = useRef<NodeJS.Timeout | null>(null);
  const clientId = useRef<string>(Math.random().toString(36).substring(7));

  const connect = useCallback(() => {
    try {
      ws.current = new WebSocket(`${wsUrl}?client_id=${clientId.current}`);

      ws.current.onopen = () => {
        console.log('WebSocket connected');
        setIsConnected(true);
        
        if (reconnectTimeout.current) {
          clearTimeout(reconnectTimeout.current);
          reconnectTimeout.current = null;
        }
      };

      ws.current.onmessage = (event) => {
        const message = JSON.parse(event.data);
        setLastMessage(message);
      };

      ws.current.onerror = (error) => {
        console.error('WebSocket error:', error);
      };

      ws.current.onclose = () => {
        console.log('WebSocket disconnected');
        setIsConnected(false);
        ws.current = null;

        reconnectTimeout.current = setTimeout(() => {
          connect();
        }, 3000);
      };
    } catch (error) {
      console.error('Failed to connect WebSocket:', error);
    }
  }, [wsUrl]);

  const disconnect = useCallback(() => {
    if (reconnectTimeout.current) {
      clearTimeout(reconnectTimeout.current);
      reconnectTimeout.current = null;
    }

    if (ws.current) {
      ws.current.close();
      ws.current = null;
    }
  }, []);

  const sendMessage = useCallback((message: WebSocketMessage) => {
    if (ws.current && ws.current.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify(message));
    }
  }, []);

  const subscribe = useCallback((entityType: 'job' | 'pipeline', entityId: string) => {
    sendMessage({
      type: `subscribe_${entityType}`,
      [`${entityType}_id`]: entityId
    });
  }, [sendMessage]);

  const unsubscribe = useCallback((entityType: 'job' | 'pipeline', entityId: string) => {
    sendMessage({
      type: `unsubscribe_${entityType}`,
      [`${entityType}_id`]: entityId
    });
  }, [sendMessage]);

  useEffect(() => {
    connect();
    return () => {
      disconnect();
    };
  }, [connect, disconnect]);

  return {
    isConnected,
    lastMessage,
    sendMessage,
    subscribe,
    unsubscribe
  };
};
