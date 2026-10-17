// Copyright (c) 2026 OpenAgenet contributors
// Initial author: JINLIANG XU
// Email: jlxufly@gmail.com
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ed25519_dalek::{Signature, VerifyingKey};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Read, Write};

fn independent_verify(v: &Value) -> Result<(), Box<dyn std::error::Error>> {
    let message = &v["message"];
    let jws = message["signature"]["value"]
        .as_str()
        .ok_or("missing jws")?;
    let parts: Vec<_> = jws.split('.').collect();
    if parts.len() != 3 {
        return Err("bad compact jws".into());
    }
    let header: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(parts[0])?)?;
    if header["alg"] != "EdDSA"
        || header["typ"] != "oan-message-v1+jws"
        || header["kid"] != v["verificationMethod"]
    {
        return Err("header binding".into());
    }
    let key_bytes: [u8; 32] = URL_SAFE_NO_PAD
        .decode(v["publicKeyJwk"]["x"].as_str().ok_or("missing key")?)?
        .try_into()
        .map_err(|_| "key length")?;
    let key = VerifyingKey::from_bytes(&key_bytes)?;
    let signature = Signature::from_slice(&URL_SAFE_NO_PAD.decode(parts[2])?)?;
    key.verify_strict(format!("{}.{}", parts[0], parts[1]).as_bytes(), &signature)?;
    // Compare decoded manifest and recomputed payload digest, not signature alone.
    let decoded: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(parts[1])?)?;
    let mut expected = message.clone();
    expected
        .as_object_mut()
        .ok_or("message object")?
        .remove("signature");
    if decoded != expected
        || decoded["context"]["senderDid"] != v["senderDid"]
        || decoded["context"]["audienceDid"] != v["audienceDid"]
    {
        return Err("manifest binding".into());
    }
    let payload = serde_json::to_vec(&decoded["payload"])?;
    let digest = format!("sha256:{:x}", Sha256::digest(payload));
    if decoded["context"]["payloadDigest"] != digest {
        return Err("payload digest".into());
    }
    Ok(())
}
fn verify_public_vector(v: &Value) -> Result<(), Box<dyn std::error::Error>> {
    let vector = &v["vector"];
    if vector["profile"] != "oan-message-v1"
        || vector["algorithm"] != "EdDSA"
        || vector["curve"] != "Ed25519"
        || vector["hash"] != "sha256"
    {
        return Err("vector profile".into());
    }
    independent_verify(vector)?;
    let jws = vector["message"]["signature"]["value"]
        .as_str()
        .ok_or("vector jws")?;
    let parts: Vec<_> = jws.split('.').collect();
    if vector["preparedInput"] != format!("{}.{}", parts[0], parts[1])
        || vector["signatureBase64url"] != parts[2]
        || vector["canonicalPayload"] != String::from_utf8(URL_SAFE_NO_PAD.decode(parts[1])?)?
        || vector["message"]["context"]["profile"] != "oan-message-v1"
        || vector["message"]["context"]["purpose"] != "request"
    {
        return Err("prepared bytes binding".into());
    }
    Ok(())
}
#[cfg(windows)]
fn connect(endpoint: &str) -> std::io::Result<std::fs::File> {
    std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(endpoint)
}
#[cfg(unix)]
fn connect(endpoint: &str) -> std::io::Result<std::os::unix::net::UnixStream> {
    std::os::unix::net::UnixStream::connect(endpoint)
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    // Token is passed on stdin by the trusted parent, never in a public vector or command line.
    let mut text = String::new();
    std::io::stdin().read_to_string(&mut text)?;
    let input: Value = serde_json::from_str(&text)?;
    if input.get("vector").is_some() {
        println!(
            "{}",
            json!({"vectorValid": verify_public_vector(&input).is_ok()})
        );
        return Ok(());
    }
    let mut output = json!({"independentValid":independent_verify(&input).is_ok()});
    if let Some(endpoint) = input["endpoint"].as_str() {
        let mut socket = connect(endpoint)?;
        let request = json!({"version":1,"id":"rust-feasibility","operation":"verify","token":input["token"],"message":input["message"]});
        writeln!(socket, "{}", request)?;
        let mut line = String::new();
        BufReader::new(socket).read_line(&mut line)?;
        let response: Value = serde_json::from_str(&line)?;
        let digest = format!(
            "sha256:{:x}",
            Sha256::digest(serde_json::to_vec(&input["message"])?)
        );
        if response["version"] != 1
            || response["id"] != "rust-feasibility"
            || (response["ok"] == true && response["inputDigest"] != digest)
        {
            return Err("IPC result binding".into());
        }
        output["ipc"] = response;
    }
    println!("{}", output);
    Ok(())
}
