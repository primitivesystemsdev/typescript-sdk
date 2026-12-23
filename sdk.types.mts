// tsc --noEmit --strict --module NodeNext --target ES2022 sdk.types.mts
import type { Artifact, Jobs } from "./index.d.ts";

// A server route can pass the view directly, without casts or .buffer.
export async function reportResponse(jobs: Jobs, file: Artifact) {
  return new Response(await jobs.artifacts.downloadVerified(file));
}

export async function artifactBlob(jobs: Jobs, id: string) {
  return new Blob([await jobs.artifacts.download(id)]);
}
