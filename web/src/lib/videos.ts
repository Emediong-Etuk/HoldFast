/**
 * Video sources for <VideoSlot>. Kept out of the "use client" component file: a server component that imports a
 * plain value from a client module gets an opaque reference, not the object, so `src` would arrive undefined.
 */
export const PITCH_VIDEO = { src: "/videos/pitch.mp4", title: "Pitch: paid when it's paid, settled when it's final (2:29)", fallbackUrl: process.env.NEXT_PUBLIC_PITCH_VIDEO_URL || undefined };
export const TECH_VIDEO = { src: "/videos/tech.mp4", title: "Technical walkthrough: architecture, transactions, tests (2:42)", fallbackUrl: process.env.NEXT_PUBLIC_TECH_VIDEO_URL || undefined };
