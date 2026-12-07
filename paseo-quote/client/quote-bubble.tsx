import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { z } from "zod";
import quoteMarkSvg from "./quote-mark.svg";

const quoteIcon = { svg: quoteMarkSvg } as const;

export const QUOTED_USER_MESSAGE_KIND = "agy-quoted-user-message";

export const quotedUserMessageSchema = z.object({
  quotes: z.array(
    z.object({
      raw: z.string(),
      preview: z.string(),
    }),
  ),
  body: z.string(),
});

export type QuotedUserMessageData = z.output<typeof quotedUserMessageSchema>;

/** Picks an AGY-matched blue that stays legible on both dark and light Paseo themes. */
export function resolveQuoteBlue(surfaceColor: string): string {
  const rgb = parseHexOrRgb(surfaceColor);
  const dark = rgb ? (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 < 0.5 : true;
  return dark ? "#6fa8e8" : "#2563eb";
}

function parseHexOrRgb(color: string): [number, number, number] | null {
  const hex = color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1]!;
    if (raw.length === 3) {
      return [
        parseInt(raw[0]! + raw[0]!, 16),
        parseInt(raw[1]! + raw[1]!, 16),
        parseInt(raw[2]! + raw[2]!, 16),
      ];
    }
    return [
      parseInt(raw.slice(0, 2), 16),
      parseInt(raw.slice(2, 4), 16),
      parseInt(raw.slice(4, 6), 16),
    ];
  }
  const rgb = color.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  if (!rgb) return null;
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
}

export function QuotedUserMessageItem({
  item,
  theme,
  layout,
}: PluginTimelineItemProps<QuotedUserMessageData>) {
  const [expanded, setExpanded] = useState(false);
  const quoteBlue = useMemo(() => resolveQuoteBlue(theme.colors.surface0), [theme.colors.surface0]);

  const styles = useMemo(() => {
    const padX = layout.compact ? 14 : 16;
    const padY = layout.compact ? 11 : 13;
    return {
      row: {
        flexDirection: "row" as const,
        justifyContent: "flex-end" as const,
        width: "100%" as const,
        marginTop: 12,
        marginBottom: 12,
      },
      bubble: {
        maxWidth: (layout.compact ? "94%" : "88%") as "94%" | "88%",
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 18,
        paddingHorizontal: padX,
        paddingVertical: padY,
        gap: 6,
      },
      quotesList: {
        gap: 4,
      },
      quoteHeader: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      quoteHeaderExpanded: {
        flexDirection: "row" as const,
        alignItems: "flex-start" as const,
        gap: 6,
      },
      iconWrap: {
        marginTop: 1,
        flexShrink: 0,
      },
      iconWrapExpanded: {
        marginTop: 4,
        flexShrink: 0,
      },
      quotePreview: {
        flexShrink: 1,
        color: quoteBlue,
        fontSize: 14,
        lineHeight: 20,
        fontWeight: "500" as const,
      },
      quoteExpandedText: {
        flexShrink: 1,
        color: quoteBlue,
        fontSize: 13.5,
        lineHeight: 20,
        fontWeight: "400" as const,
      },
      body: {
        color: theme.colors.foreground,
        fontSize: 14.5,
        lineHeight: 22,
      },
    };
  }, [theme, layout.compact, quoteBlue]);

  return (
    <View style={styles.row}>
      <View style={styles.bubble}>
        <View style={styles.quotesList}>
          {item.data.quotes.map((quote, index) => (
            <Pressable
              key={index}
              accessibilityRole="button"
              accessibilityLabel={expanded ? "Collapse quoted text" : "Expand quoted text"}
              accessibilityState={{ expanded }}
              onPress={() => setExpanded((value) => !value)}
              style={expanded ? styles.quoteHeaderExpanded : styles.quoteHeader}
            >
              <View style={expanded ? styles.iconWrapExpanded : styles.iconWrap}>
                <Icon icon={quoteIcon} size={13} color={quoteBlue} />
              </View>
              <Text
                selectable={expanded}
                numberOfLines={expanded ? undefined : 1}
                ellipsizeMode="tail"
                style={expanded ? styles.quoteExpandedText : styles.quotePreview}
              >
                {expanded ? quote.raw : quote.preview}
              </Text>
            </Pressable>
          ))}
        </View>
        {item.data.body ? (
          <Text selectable style={styles.body}>
            {item.data.body}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
