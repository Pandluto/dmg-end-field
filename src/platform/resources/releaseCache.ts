import type { InstalledImagePackage } from './imagePackage';
import type { InstalledResourcePackage } from './resourcePackage';

// The worker and the application read the same pointer. Changing one Cache
// entry publishes both verified packages, even if the tab closes immediately.
export const RELEASE_INDEX = 'dmg-official-release-v1';
const POINTER = '/__dmg_official_active';
export type ReleaseSlot = 'a' | 'b';
export const DATA_CACHE = 'dmg-resource-pack-v1';
export const IMAGE_CACHE = 'dmg-image-pack-v1';

export function slotCache(name: string, slot?: ReleaseSlot) {
  return slot ? `${name}-${slot}` : name;
}

export async function activeSlot(): Promise<ReleaseSlot | undefined> {
  if (typeof caches === 'undefined' || !caches.has || !await caches.has(RELEASE_INDEX)) return;
  const index = await caches.open(RELEASE_INDEX);
  const entry = await index.match(POINTER);
  const value = await entry?.text();
  return value === 'a' || value === 'b' ? value : undefined;
}

export type InstalledRelease = { data: InstalledResourcePackage; images: InstalledImagePackage };

export async function readRelease(slot: ReleaseSlot): Promise<InstalledRelease | null> {
  const response = await (await caches.open(RELEASE_INDEX)).match(`${POINTER}-${slot}`);
  if (!response) return null;
  try { return await response.json(); } catch { return null; }
}

export async function publishRelease(slot: ReleaseSlot, release: InstalledRelease) {
  const index = await caches.open(RELEASE_INDEX);
  await index.put(`${POINTER}-${slot}`, new Response(JSON.stringify(release)));
  await index.put(POINTER, new Response(slot));
}

// Call after verifying both packages. A failed publication leaves both legacy caches readable.
export async function clearLegacyReleaseCaches(verifiedSlot: ReleaseSlot) {
  if (await activeSlot() !== verifiedSlot) return;
  await Promise.all([DATA_CACHE, IMAGE_CACHE].map(name => caches.delete(name)));
}

export async function clearReleaseCaches() {
  await Promise.all([RELEASE_INDEX, DATA_CACHE, IMAGE_CACHE, slotCache(DATA_CACHE, 'a'), slotCache(DATA_CACHE, 'b'),
    slotCache(IMAGE_CACHE, 'a'), slotCache(IMAGE_CACHE, 'b')].map(name => caches.delete(name)));
}
