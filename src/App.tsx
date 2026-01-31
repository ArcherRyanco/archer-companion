import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import './index.css';

interface Session {
  key: string;
  label?: string;
  kind: string;
  channel?: string;
  displayName?: string;
  updatedAt?: number;
  totalTokens?: number;
  model?: string;
}

interface Message {
  role: string;
  content: any;
  timestamp?: number;
}

interface ConnectionStatus {
  connected: boolean;
  url?: string;
  error?: string;
}

function App() {
  const [status, setStatus] = useState<ConnectionStatus>({ connected: false });
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selectedSession, setSelectedSession] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messageInput, setMessageInput] = useState('');
  const [hideHeartbeats, setHideHeartbeats] = useState(true);
  const [gatewayUrl, setGatewayUrl] = useState('ws://100.119.207.52:18789');
  const [gatewayToken, setGatewayToken] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [loading, setLoading] = useState(false);

  // Load saved settings
  useEffect(() => {
    const saved = localStorage.getItem('archer-settings');
    if (saved) {
      const settings = JSON.parse(saved);
      setGatewayUrl(settings.url || 'ws://100.119.207.52:18789');
      setGatewayToken(settings.token || '');
      setHideHeartbeats(settings.hideHeartbeats ?? true);
    }
  }, []);

  // Auto-connect on load
  useEffect(() => {
    const saved = localStorage.getItem('archer-settings');
    if (saved) {
      const settings = JSON.parse(saved);
      if (settings.token) {
        handleConnect(settings.url, settings.token);
      } else {
        setShowSettings(true);
      }
    } else {
      setShowSettings(true);
    }
  }, []);

  // Listen for gateway events
  useEffect(() => {
    const unlistenConnected = listen('gateway-connected', () => {
      setStatus(s => ({ ...s, connected: true }));
    });

    const unlistenDisconnected = listen('gateway-disconnected', () => {
      setStatus({ connected: false, error: 'Disconnected' });
    });

    const unlistenError = listen<string>('gateway-error', (event) => {
      setStatus(s => ({ ...s, error: event.payload }));
    });

    return () => {
      unlistenConnected.then(f => f());
      unlistenDisconnected.then(f => f());
      unlistenError.then(f => f());
    };
  }, []);

  // Poll sessions when connected
  useEffect(() => {
    if (!status.connected) return;

    const fetchSessions = async () => {
      try {
        const result = await invoke<Session[]>('get_sessions');
        setSessions(result);
      } catch (e) {
        console.error('Failed to fetch sessions:', e);
      }
    };

    fetchSessions();
    const interval = setInterval(fetchSessions, 5000);
    return () => clearInterval(interval);
  }, [status.connected]);

  // Fetch messages when session selected
  useEffect(() => {
    if (!selectedSession || !status.connected) return;

    const fetchMessages = async () => {
      try {
        const result = await invoke<Message[]>('get_session_history', {
          sessionKey: selectedSession,
          limit: 50,
        });
        setMessages(result.reverse());
      } catch (e) {
        console.error('Failed to fetch messages:', e);
      }
    };

    fetchMessages();
    const interval = setInterval(fetchMessages, 3000);
    return () => clearInterval(interval);
  }, [selectedSession, status.connected]);

  const handleConnect = async (url?: string, token?: string) => {
    const connectUrl = url || gatewayUrl;
    const connectToken = token || gatewayToken;
    
    setLoading(true);
    try {
      const result = await invoke<ConnectionStatus>('connect_gateway', {
        url: connectUrl,
        token: connectToken,
      });
      setStatus(result);
      
      if (result.connected) {
        localStorage.setItem('archer-settings', JSON.stringify({
          url: connectUrl,
          token: connectToken,
          hideHeartbeats,
        }));
        setShowSettings(false);
      }
    } catch (e: any) {
      setStatus({ connected: false, error: e.toString() });
    }
    setLoading(false);
  };

  const handleSendMessage = async () => {
    if (!messageInput.trim() || !selectedSession) return;

    try {
      await invoke('send_message', {
        sessionKey: selectedSession,
        message: messageInput,
      });
      setMessageInput('');
    } catch (e) {
      console.error('Failed to send message:', e);
    }
  };

  const handleFileUpload = async () => {
    if (!selectedSession) return;

    const file = await open({
      multiple: false,
      title: 'Select file to upload',
    });

    if (file) {
      try {
        await invoke('upload_file', {
          sessionKey: selectedSession,
          filePath: file,
        });
      } catch (e) {
        console.error('Failed to upload file:', e);
      }
    }
  };

  const filteredSessions = hideHeartbeats
    ? sessions.filter(s => !s.key.includes(':cron:') && s.kind !== 'heartbeat')
    : sessions;

  const getSessionLabel = (session: Session) => {
    if (session.label) return session.label;
    if (session.key.includes(':main:main')) return '🏠 Main';
    if (session.key.includes(':subagent:')) return '🤖 ' + (session.displayName || 'Sub-agent');
    if (session.key.includes(':cron:')) return '⏰ Cron';
    return session.displayName || session.key.split(':').pop() || 'Session';
  };

  const formatContent = (content: any): string => {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .filter(c => c.type === 'text')
        .map(c => c.text)
        .join('\n');
    }
    return JSON.stringify(content);
  };

  const formatTime = (timestamp?: number) => {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  // Settings panel
  if (showSettings) {
    return (
      <div className="h-screen bg-gray-50 dark:bg-gray-900 p-4 flex flex-col">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white">🎯 Archer</h1>
          {status.connected && (
            <button
              onClick={() => setShowSettings(false)}
              className="text-gray-500 hover:text-gray-700 dark:text-gray-400"
            >
              ✕
            </button>
          )}
        </div>

        <div className="space-y-4 flex-1">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Gateway URL
            </label>
            <input
              type="text"
              value={gatewayUrl}
              onChange={(e) => setGatewayUrl(e.target.value)}
              className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
              placeholder="ws://100.119.207.52:18789"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Gateway Token
            </label>
            <input
              type="password"
              value={gatewayToken}
              onChange={(e) => setGatewayToken(e.target.value)}
              className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
              placeholder="Your gateway token"
            />
            <p className="text-xs text-gray-500 mt-1">
              Find in ~/.clawdbot/clawdbot.json → gateway.auth.token
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="hideHeartbeats"
              checked={hideHeartbeats}
              onChange={(e) => setHideHeartbeats(e.target.checked)}
              className="rounded border-gray-300"
            />
            <label htmlFor="hideHeartbeats" className="text-sm text-gray-700 dark:text-gray-300">
              Hide heartbeat sessions
            </label>
          </div>

          {status.error && (
            <div className="p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded-lg text-sm">
              {status.error}
            </div>
          )}
        </div>

        <button
          onClick={() => handleConnect()}
          disabled={loading || !gatewayToken}
          className="w-full py-2 px-4 bg-archer-600 hover:bg-archer-700 disabled:bg-gray-400 text-white rounded-lg font-medium transition-colors"
        >
          {loading ? 'Connecting...' : 'Connect'}
        </button>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-gray-50 dark:bg-gray-900">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${status.connected ? 'bg-green-500' : 'bg-red-500'}`} />
          <span className="font-semibold text-gray-900 dark:text-white">🎯 Archer</span>
        </div>
        <button
          onClick={() => setShowSettings(true)}
          className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
        >
          ⚙️
        </button>
      </div>

      <div className="flex-1 flex overflow-hidden">
        {/* Sessions sidebar */}
        <div className="w-1/3 border-r border-gray-200 dark:border-gray-700 overflow-y-auto bg-white dark:bg-gray-800">
          <div className="p-2 border-b border-gray-200 dark:border-gray-700">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500 uppercase">Sessions</span>
              <span className="text-xs text-gray-400">{filteredSessions.length}</span>
            </div>
          </div>
          
          {filteredSessions.map((session) => (
            <button
              key={session.key}
              onClick={() => setSelectedSession(session.key)}
              className={`w-full p-3 text-left border-b border-gray-100 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors ${
                selectedSession === session.key ? 'bg-archer-50 dark:bg-archer-900/20' : ''
              }`}
            >
              <div className="font-medium text-gray-900 dark:text-white text-sm truncate">
                {getSessionLabel(session)}
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400 mt-1 flex justify-between">
                <span>{session.model?.split('/').pop() || 'unknown'}</span>
                <span>{session.totalTokens?.toLocaleString() || 0} tokens</span>
              </div>
            </button>
          ))}
        </div>

        {/* Chat area */}
        <div className="flex-1 flex flex-col">
          {selectedSession ? (
            <>
              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {messages.map((msg, i) => (
                  <div
                    key={i}
                    className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-lg px-3 py-2 ${
                        msg.role === 'user'
                          ? 'bg-archer-600 text-white'
                          : 'bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-white'
                      }`}
                    >
                      <div className="text-sm whitespace-pre-wrap break-words">
                        {formatContent(msg.content)}
                      </div>
                      <div className={`text-xs mt-1 ${
                        msg.role === 'user' ? 'text-archer-200' : 'text-gray-500'
                      }`}>
                        {formatTime(msg.timestamp)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Input */}
              <div className="p-3 border-t border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                <div className="flex gap-2">
                  <button
                    onClick={handleFileUpload}
                    className="p-2 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
                    title="Upload file"
                  >
                    📎
                  </button>
                  <input
                    type="text"
                    value={messageInput}
                    onChange={(e) => setMessageInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                    placeholder="Type a message..."
                    className="flex-1 rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white text-sm"
                  />
                  <button
                    onClick={handleSendMessage}
                    disabled={!messageInput.trim()}
                    className="px-4 py-2 bg-archer-600 hover:bg-archer-700 disabled:bg-gray-400 text-white rounded-lg text-sm font-medium"
                  >
                    Send
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-gray-500 dark:text-gray-400">
              Select a session to view messages
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
