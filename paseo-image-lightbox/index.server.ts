import type { PluginServerContext } from "@getpaseo/plugin/server";
import { listAgentImages, readLightboxImage } from "./server/scanner";
import { listAgentImagesRpc, readLightboxImageRpc } from "./shared/lightbox";

export default function contribute(server: PluginServerContext) {
  server.handle(listAgentImagesRpc, listAgentImages);
  server.handle(readLightboxImageRpc, readLightboxImage);
  return () => {};
}
