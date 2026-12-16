// @story 12.2
// @implements AC-01 (Tauri v2 build script required for tauri::generate_context!() compilation)
fn main() {
    println!("cargo:rerun-if-changed=../../dist/index.html");
    println!("cargo:rerun-if-changed=../../dist/assets");
    tauri_build::build();
}
