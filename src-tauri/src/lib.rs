use base64::Engine;
use std::fs;
use std::path::PathBuf;

/// Opens the native OS Save File dialog (Windows IFileSaveDialog) and returns the chosen path.
#[tauri::command]
async fn pick_save_path(
    suggested_name: String,
    ext: String,
    filter_label: String,
) -> Result<Option<String>, String> {
    let dialog = rfd::AsyncFileDialog::new()
        .set_title("导出高分辨率照片墙")
        .set_file_name(&suggested_name)
        .add_filter(&filter_label, &[ext.as_str()]);

    let handle = dialog.save_file().await;
    Ok(handle.map(|f| f.path().to_string_lossy().into_owned()))
}

/// Receives raw binary image bytes over Tauri v2 raw IPC (zero JSON/base64 bloat for 100MP exports)
/// and writes them directly to the user-selected destination path.
#[tauri::command]
fn write_export_file(request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    let path_b64 = request
        .headers()
        .get("x-export-path-b64")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "缺少导出目标路径请求头".to_string())?;

    let path_bytes = base64::engine::general_purpose::STANDARD
        .decode(path_b64)
        .map_err(|e| format!("导出路径解码失败: {e}"))?;
    let path_str =
        String::from_utf8(path_bytes).map_err(|e| format!("导出路径 UTF-8 解析失败: {e}"))?;
    let dest = PathBuf::from(&path_str);

    let raw_bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("导出数据格式错误：预期为原始二进制流".to_string())
        }
    };

    fs::write(&dest, raw_bytes).map_err(|e| format!("写入导出文件失败: {e}"))?;
    Ok(raw_bytes.len() as u64)
}

/// Reveals the exported image file in Windows File Explorer (or macOS Finder).
#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| format!("打开资源管理器失败: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|e| format!("打开访达失败: {e}"))?;
        return Ok(());
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = path;
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            pick_save_path,
            write_export_file,
            reveal_in_explorer
        ])
        .run(tauri::generate_context!())
        .expect("error while running PhotoWall Studio");
}
