import { defineTranslations } from "@getpaseo/plugin/client";

export const messages = defineTranslations({
  resources: {
    en: {
      copyWorkspaceId: "Copy workspace ID",
      commandDescription: "Copy the active workspace ID to the clipboard",
      copiedToast: "Copied workspace ID: {{id}}",
      copyFailedToast: "Could not copy workspace ID",
    },
    "zh-CN": {
      copyWorkspaceId: "复制工作区 ID",
      commandDescription: "复制当前工作区 ID 到剪贴板",
      copiedToast: "已复制工作区 ID：{{id}}",
      copyFailedToast: "复制工作区 ID 失败",
    },
  },
});
