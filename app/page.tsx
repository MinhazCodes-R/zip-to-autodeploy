"use client";

import { useState, useCallback } from "react";
import { useDropzone } from "react-dropzone";

export default function DeployPage() {
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

  const onDrop = useCallback(async (acceptedFiles: File[]) => {
    if (!acceptedFiles.length) return;

    setUploading(true);
    setMessage("");
    setIsError(false);

    const formData = new FormData();
    formData.append("file", acceptedFiles[0]); // only one zip for now

    try {
      const res = await fetch("/api/deploy", {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        let errorMessage = `Upload failed: ${res.status} ${res.statusText}`;
        try {
          const errorData = await res.json();
          errorMessage = errorData.error || errorMessage;
        } catch {
          // If response isn't JSON, use the status text
          const text = await res.text();
          errorMessage = text || errorMessage;
        }
        setMessage(errorMessage);
        setIsError(true);
        setUploading(false);
        return;
      }

      const data = await res.json();
      setMessage(data.status || data.error || "Uploaded successfully");
      setIsError(false);
    } catch (err) {
      console.error("Upload error:", err);
      setMessage(`Upload failed: ${err instanceof Error ? err.message : "Unknown error"}`);
      setIsError(true);
    }

    setUploading(false);
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: false,
    accept: {
      "application/zip": [".zip"],
      "application/x-tar": [".tar", ".tar.gz"]
    }
  });

  return (
    <div className="flex flex-col items-center justify-center h-[90vh] gap-6">
      <h1 className="text-3xl font-bold">Deploy Your Package</h1>

      <div
        {...getRootProps()}
        className={`w-[400px] h-[200px] flex items-center justify-center border-2 border-dashed rounded-lg cursor-pointer transition ${
          isDragActive ? "border-blue-500 bg-blue-50" : "border-gray-400"
        }`}
      >
        <input {...getInputProps()} />

        {isDragActive ? (
          <p className="text-blue-500">Drop your file here…</p>
        ) : (
          <p>Drag & drop a ZIP/TAR file here, or click to select</p>
        )}
      </div>

      {uploading && <p className="text-yellow-600">Uploading…</p>}
      {message && (
        <p className={isError ? "text-red-600" : "text-green-600"}>
          {message}
        </p>
      )}
    </div>
  );
}
