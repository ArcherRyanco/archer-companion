use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Mutex;

mod gateway;
use gateway::GatewayClient;

// Shared state
pub struct AppState {
    pub gateway: Arc<Mutex<Option<GatewayClient>>>,
    pub gateway_url: Arc<Mutex<String>>,
    pub gateway_token: Arc<Mutex<String>>,
}

// Types
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub key: String,
    pub label: Option<String>,
    pub kind: String,
    pub channel: Option<String>,
    #[serde(rename = "displayName")]
    pub display_name: Option<String>,
    #[serde(rename = "updatedAt")]
    pub updated_at: Option<u64>,
    #[serde(rename = "totalTokens")]
    pub total_tokens: Option<u64>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Message {
    pub role: String,
    pub content: serde_json::Value,
    pub timestamp: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionStatus {
    pub connected: bool,
    pub url: Option<String>,
    pub error: Option<String>,
}

// Commands

#[tauri::command]
async fn connect_gateway(
    url: String,
    token: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ConnectionStatus, String> {
    let mut gateway_url = state.gateway_url.lock().await;
    let mut gateway_token = state.gateway_token.lock().await;
    let mut gateway = state.gateway.lock().await;

    *gateway_url = url.clone();
    *gateway_token = token.clone();

    match GatewayClient::connect(&url, &token, app.clone()).await {
        Ok(client) => {
            *gateway = Some(client);
            Ok(ConnectionStatus {
                connected: true,
                url: Some(url),
                error: None,
            })
        }
        Err(e) => Ok(ConnectionStatus {
            connected: false,
            url: Some(url),
            error: Some(e.to_string()),
        }),
    }
}

#[tauri::command]
async fn disconnect_gateway(state: State<'_, AppState>) -> Result<(), String> {
    let mut gateway = state.gateway.lock().await;
    if let Some(client) = gateway.take() {
        client.close().await;
    }
    Ok(())
}

#[tauri::command]
async fn get_sessions(
    state: State<'_, AppState>,
) -> Result<Vec<Session>, String> {
    let gateway = state.gateway.lock().await;
    match gateway.as_ref() {
        Some(client) => client.list_sessions().await,
        None => Err("Not connected to gateway".to_string()),
    }
}

#[tauri::command]
async fn get_session_history(
    session_key: String,
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> Result<Vec<Message>, String> {
    let gateway = state.gateway.lock().await;
    match gateway.as_ref() {
        Some(client) => client.get_history(&session_key, limit.unwrap_or(50)).await,
        None => Err("Not connected to gateway".to_string()),
    }
}

#[tauri::command]
async fn send_message(
    session_key: String,
    message: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let gateway = state.gateway.lock().await;
    match gateway.as_ref() {
        Some(client) => client.send_message(&session_key, &message).await,
        None => Err("Not connected to gateway".to_string()),
    }
}

#[tauri::command]
async fn upload_file(
    session_key: String,
    file_path: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let gateway = state.gateway.lock().await;
    match gateway.as_ref() {
        Some(client) => client.upload_file(&session_key, &file_path).await,
        None => Err("Not connected to gateway".to_string()),
    }
}

#[tauri::command]
async fn get_connection_status(state: State<'_, AppState>) -> Result<ConnectionStatus, String> {
    let gateway = state.gateway.lock().await;
    let url = state.gateway_url.lock().await;
    
    Ok(ConnectionStatus {
        connected: gateway.is_some(),
        url: if url.is_empty() { None } else { Some(url.clone()) },
        error: None,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = AppState {
        gateway: Arc::new(Mutex::new(None)),
        gateway_url: Arc::new(Mutex::new(String::new())),
        gateway_token: Arc::new(Mutex::new(String::new())),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            connect_gateway,
            disconnect_gateway,
            get_sessions,
            get_session_history,
            send_message,
            upload_file,
            get_connection_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
