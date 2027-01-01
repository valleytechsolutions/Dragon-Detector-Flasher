// Keep the exact release bytes between preflight and the installer's write.
export async function verifyManifestFiles(manifest, base, checksums, {fetchImpl=fetch, signal}={}) {
  const files = new Map();
  const parts = manifest.builds.flatMap(build => build.parts);
  for (const {path} of parts) {
    if (!/^[a-z0-9_.-]+\.bin$/.test(path) || !Object.hasOwn(checksums, path) || !/^[a-f0-9]{64}$/.test(checksums[path]))
      throw new Error('The selected firmware has no valid file checksum. Reload the page.');
  }
  await Promise.all(parts.map(async ({path}) => {
    const response = await fetchImpl(new URL(path, base).href, {signal, cache:'no-cache'});
    if (!response.ok) throw new Error(path + ' could not be downloaded.');
    const data = await response.arrayBuffer();
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(b => b.toString(16).padStart(2, '0')).join('');
    if (digest !== checksums[path]) throw new Error(path + ' failed checksum verification.');
    files.set(path, data);
  }));
  return files;
}

export function createVerifiedInstallManifest(manifest, files, {createURL=URL.createObjectURL, revokeURL=URL.revokeObjectURL}={}) {
  const urls = [], copy = structuredClone(manifest);
  const revoke = () => {for (const url of urls.splice(0)) revokeURL(url);};
  try {
    for (const part of copy.builds.flatMap(build => build.parts)) {
      const data = files?.get(part.path);
      if (!(data instanceof ArrayBuffer)) throw new Error(part.path + ' was not checked. Select the board again.');
      const url = createURL(new Blob([data], {type:'application/octet-stream'}));
      urls.push(url);part.path = url;
    }
    const manifestURL = createURL(new Blob([JSON.stringify(copy)], {type:'application/json'}));
    urls.push(manifestURL);
    return {manifest:copy, manifestURL, revoke};
  } catch (error) {revoke();throw error;}
}
