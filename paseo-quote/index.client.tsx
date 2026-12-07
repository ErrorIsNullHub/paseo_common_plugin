import type { PluginClientContext } from "@getpaseo/plugin/client";
import { parseQuotedUserMessage } from "./client/format";
import {
  QUOTED_USER_MESSAGE_KIND,
  QuotedUserMessageItem,
  quotedUserMessageSchema,
} from "./client/quote-bubble";
import { SideChatPanel } from "./client/side-chat-panel";
import { installSelectionBar } from "./client/web";

export default function contribute(client: PluginClientContext) {
  const removeTransformer = client.addTimelineTransformer({
    id: QUOTED_USER_MESSAGE_KIND,
    query: { itemType: "user_message" },
    transform({ item }) {
      const parsed = parseQuotedUserMessage(item.text);
      if (!parsed) return undefined;
      return {
        items: [
          {
            type: "plugin",
            kind: QUOTED_USER_MESSAGE_KIND,
            version: 1,
            data: {
              quotes: parsed.quotes.map((quote) => ({
                raw: quote.raw,
                preview: quote.preview,
              })),
              body: parsed.body,
            },
          },
        ],
      };
    },
  });

  const removeRenderer = client.addTimelineRenderer({
    kind: QUOTED_USER_MESSAGE_KIND,
    version: 1,
    schema: quotedUserMessageSchema,
    Component: QuotedUserMessageItem,
  });

  const removePanel = client.addAgentPanel({
    id: "side-chat",
    title: "Side chat",
    icon: "MessagesSquare",
    locations: ["explorer", "workspace"],
    Component: SideChatPanel,
  });

  const removeBar = installSelectionBar(client);

  return () => {
    removeBar();
    removePanel();
    removeRenderer();
    removeTransformer();
  };
}
