// tsc --noEmit --strict --module NodeNext --target ES2022 sdk.types.mts
import type { Artifact, Evidence, Jobs, Run } from "./index.d.ts";

// A server route can pass the view directly, without casts or .buffer.
export async function reportResponse(jobs: Jobs, file: Artifact) {
  return new Response(await jobs.artifacts.downloadVerified(file));
}

export async function artifactBlob(jobs: Jobs, id: string) {
  return new Blob([await jobs.artifacts.download(id)]);
}

export async function checkSnapshot(jobs: Jobs, id: string, signal?: AbortSignal) {
  const { run, verify } = await jobs.runs.snapshot(id, signal);
  const saved: Run = run;
  const proof: Evidence & { platformVerified: true; digests: string[] } = await verify();
  const legacy: typeof proof = await jobs.runs.verify(id, signal);
  return { saved, proof, legacy };
}
