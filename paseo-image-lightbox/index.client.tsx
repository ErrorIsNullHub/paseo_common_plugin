import type { PluginClientContext } from "@getpaseo/plugin/client";
import { installFloatingImageLightbox } from "./client/web";

export default function contribute(client: PluginClientContext) {
  const controller = installFloatingImageLightbox(client);

  const removeCommand = client.addCommandCenterItem({
    id: "open-floating-lightbox",
    title: "打开悬浮图片画廊",
    icon: "Images",
    keywords: ["image", "gallery", "lightbox", "photo", "图片", "灯箱", "画廊"],
    context: "workspace",
    onSelect() {
      controller.openGallery();
    },
  });

  const removeSlash = client.addSlashCommand({
    name: "images",
    description: "打开当前 Agent 悬浮图片画廊",
    argumentHint: "",
    context: "workspace",
    onSubmit() {
      controller.openGallery();
    },
  });

  return () => {
    removeSlash();
    removeCommand();
    controller.dispose();
  };
}
