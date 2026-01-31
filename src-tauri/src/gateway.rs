use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::{connect_async, tungstenite::Message as WsMessage};
use url::Url;

use crate::{Message, Session};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RpcRequest {
    jsonrpc: String,
    id: u64,
    method: String,
    params: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RpcResponse {
    jsonrpc: String,
    id: Option<u64>,
    result: Option<Value>,
    error: Option<RpcError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RpcError {
    code: i32,
    message: String,
}

pub struct GatewayClient {
    tx: mpsc::Sender<String>,
    request_id: Arc<Mutex<u64>>,
    pending: Arc<Mutex<std::collections::HashMap<u64, tokio::sync::oneshot::Sender<Value>>>>,
}

impl GatewayClient {
    pub async fn connect(
        url: &str,
        token: &str,
        app: AppHandle,
    ) -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        let ws_url = format!("{}?token={}", url, token);
        let url = Url::parse(&ws_url)?;
        
        let (ws_stream, _) = connect_async(url).await?;
        let (mut write, mut read) = ws_stream.split();

        let (tx, mut rx) = mpsc::channel::<String>(100);
        let pending: Arc<Mutex<std::collections::HashMap<u64, tokio::sync::oneshot::Sender<Value>>>> =
            Arc::new(Mutex::new(std::collections::HashMap::new()));
        let pending_clone = pending.clone();

        // Send task
        tokio::spawn(async move {
            while let Some(msg) = rx.recv().await {
                if write.send(WsMessage::Text(msg)).await.is_err() {
                    break;
                }
            }
        });

        // Receive task
        let app_clone = app.clone();
        tokio::spawn(async move {
            while let Some(msg) = read.next().await {
                match msg {
                    Ok(WsMessage::Text(text)) => {
                        if let Ok(response) = serde_json::from_str::<RpcResponse>(&text) {
                            if let Some(id) = response.id {
                                let mut pending = pending_clone.lock().await;
                                if let Some(sender) = pending.remove(&id) {
                                    let result = response.result.unwrap_or(Value::Null);
                                    let _ = sender.send(result);
                                }
                            } else {
                                // Event/notification
                                let _ = app_clone.emit("gateway-event", text);
                            }
                        }
                    }
                    Ok(WsMessage::Close(_)) => {
                        let _ = app_clone.emit("gateway-disconnected", ());
                        break;
                    }
                    Err(_) => {
                        let _ = app_clone.emit("gateway-error", "Connection error");
                        break;
                    }
                    _ => {}
                }
            }
        });

        // Emit connected
        let _ = app.emit("gateway-connected", ());

        Ok(Self {
            tx,
            request_id: Arc::new(Mutex::new(0)),
            pending,
        })
    }

    async fn call(&self, method: &str, params: Value) -> Result<Value, String> {
        let mut id = self.request_id.lock().await;
        *id += 1;
        let request_id = *id;
        drop(id);

        let request = RpcRequest {
            jsonrpc: "2.0".to_string(),
            id: request_id,
            method: method.to_string(),
            params,
        };

        let (response_tx, response_rx) = tokio::sync::oneshot::channel();
        
        {
            let mut pending = self.pending.lock().await;
            pending.insert(request_id, response_tx);
        }

        let msg = serde_json::to_string(&request).map_err(|e| e.to_string())?;
        self.tx.send(msg).await.map_err(|e| e.to_string())?;

        match tokio::time::timeout(std::time::Duration::from_secs(30), response_rx).await {
            Ok(Ok(result)) => Ok(result),
            Ok(Err(_)) => Err("Response channel closed".to_string()),
            Err(_) => Err("Request timeout".to_string()),
        }
    }

    pub async fn list_sessions(&self) -> Result<Vec<Session>, String> {
        let result = self
            .call(
                "sessions.list",
                json!({
                    "activeMinutes": 1440,
                    "messageLimit": 0
                }),
            )
            .await?;

        let sessions = result
            .get("sessions")
            .and_then(|s| serde_json::from_value::<Vec<Session>>(s.clone()).ok())
            .unwrap_or_default();

        Ok(sessions)
    }

    pub async fn get_history(&self, session_key: &str, limit: u32) -> Result<Vec<Message>, String> {
        let result = self
            .call(
                "sessions.history",
                json!({
                    "sessionKey": session_key,
                    "limit": limit,
                    "includeTools": false
                }),
            )
            .await?;

        let messages = result
            .get("messages")
            .and_then(|m| serde_json::from_value::<Vec<Message>>(m.clone()).ok())
            .unwrap_or_default();

        Ok(messages)
    }

    pub async fn send_message(&self, session_key: &str, message: &str) -> Result<(), String> {
        self.call(
            "sessions.send",
            json!({
                "sessionKey": session_key,
                "message": message
            }),
        )
        .await?;
        Ok(())
    }

    pub async fn upload_file(&self, session_key: &str, file_path: &str) -> Result<String, String> {
        // Read file and encode as base64
        let contents = tokio::fs::read(file_path)
            .await
            .map_err(|e| e.to_string())?;
        
        let encoded = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &contents);
        
        let filename = std::path::Path::new(file_path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file");

        let result = self
            .call(
                "sessions.send",
                json!({
                    "sessionKey": session_key,
                    "message": format!("[Uploaded file: {}]", filename),
                    "attachments": [{
                        "filename": filename,
                        "data": encoded
                    }]
                }),
            )
            .await?;

        Ok(result.to_string())
    }

    pub async fn close(self) {
        drop(self.tx);
    }
}
