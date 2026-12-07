import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const lightboxImageSchema = z.object({
  /** Stable unique ID for this image within the daemon cache. */
  id: z.string(),
  /** How the image bytes can be resolved. */
  kind: z.enum(["file", "url", "inline"]),
  /** Local file path, http(s) URL, or synthetic key for inline base64 images. */
  src: z.string(),
  /** Display filename or short caption. */
  name: z.string(),
  /** Whether the image came from the agent's reply or the user's message. */
  role: z.enum(["agent", "user"]),
  /** Short source descriptor, e.g. "assistant", "user", or linked markdown filename. */
  source: z.string(),
  /** Grouping key for the specific message/reply that output this image. */
  messageId: z.string(),
  /** Chronological index of the message within the conversation (0-based). */
  messageIndex: z.number().int().nonnegative(),
  /** Exact appearance order of this image within its message (0-based). */
  orderInMessage: z.number().int().nonnegative(),
  /** ISO timestamp of the timeline entry where the image appeared. */
  timestamp: z.string(),
  /** Known MIME type if available. */
  mimeType: z.string().optional(),
  /** Natural pixel width when known. */
  width: z.number().int().positive().optional(),
  /** Natural pixel height when known. */
  height: z.number().int().positive().optional(),
});

export type LightboxImage = z.output<typeof lightboxImageSchema>;

export const listAgentImagesRpc = defineRpc({
  name: "lightbox.list_images",
  input: z.object({
    agentId: z.string(),
  }),
  output: z.object({
    images: z.array(lightboxImageSchema),
  }),
});

export const readLightboxImageRpc = defineRpc({
  name: "lightbox.read_image",
  input: z.object({
    id: z.string(),
    thumbnail: z.boolean().optional(),
  }),
  output: z.object({
    mimeType: z.string(),
    base64: z.string(),
  }),
});
