import { useRef, useState } from "react";

const described = (files) => files.filter(Boolean).map((f) => ({ name: f.name, size: f.size || 0 }));
const bytesOf = (files) => files.reduce((n, f) => n + f.size, 0);

// How far along an upload is, for <UploadProgress> (components/common/UploadProgress.jsx) to show.
//
// `send(files, (transfer) => api(..., transfer))` sends one request carrying `files` (File objects, or null for one
// left out); the API call passes `transfer` ({ onProgress, signal }) on to request(). It resolves or fails as the call
// does, and the bar clears when it ends (a failure's reason is the caller's to show, as before).
// `batch(files, async () => { await send(...); await send(...) })`: several requests counted as one upload of all
// `files` ("file 2 of 5", and how far along all of them are). `cancel()` stops it: the call fails with "Upload cancelled.".
// `state`: null, or { name, index, count, fileSent, fileSize, sent, total, processing } (index counts from 1; sent
// and total are of the whole batch; processing: all sent, the server is still saving it).
export function useUpload() {
  const [state, setState] = useState(null);
  const current = useRef(null); // the upload shown: { files, total, doneBytes, doneCount, controller }
  const inBatch = useRef(null);

  const start = (files) => {
    const list = described(files);
    const job = { files: list, total: bytesOf(list), doneBytes: 0, doneCount: 0, controller: new AbortController() };
    current.current = job;
    return job;
  };
  const finish = (job) => {
    if (current.current !== job) return; // another upload took its place
    current.current = null;
    setState(null);
  };

  // where the upload is: `these` are the files of the request on its way, `sent` bytes of them sent
  const show = (job, these, sent, processing) => {
    let before = 0;
    let i = 0;
    while (i < these.length - 1 && sent >= before + these[i].size) before += these[i++].size;
    const file = these[i] || { name: "", size: 0 };
    setState({
      name: file.name,
      index: Math.min(job.doneCount + i + 1, job.files.length),
      count: job.files.length,
      fileSent: processing ? file.size : Math.max(0, Math.min(file.size, sent - before)),
      fileSize: file.size,
      sent: Math.min(job.total, job.doneBytes + sent),
      total: job.total,
      processing,
    });
  };

  const send = async (files, call) => {
    const own = !inBatch.current;
    const job = own ? start(files) : inBatch.current;
    const these = described(files);
    const size = bytesOf(these);
    const transfer = {
      signal: job.controller.signal,
      // loaded and total are of the whole request (the form around the files too), so they're scaled to the files
      onProgress: ({ loaded, total, sent }) => {
        if (current.current !== job) return;
        show(job, these, sent ? size : total ? Math.min(1, loaded / total) * size : 0, !!sent);
      },
    };
    show(job, these, 0, false);
    try {
      const out = await call(transfer);
      job.doneBytes += size;
      job.doneCount += these.length;
      return out;
    } finally {
      if (own) finish(job);
    }
  };

  const batch = async (files, fn) => {
    const job = start(files);
    inBatch.current = job;
    try {
      return await fn();
    } finally {
      if (inBatch.current === job) inBatch.current = null;
      finish(job);
    }
  };

  const cancel = () => current.current?.controller.abort();

  return { state, send, batch, cancel };
}
