import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Text, View } from "react-native";
import {
  allowedAppsSettings,
  normalizeAllowedApps,
  removeAllowedApp,
} from "../shared/cua-approval";

export function AllowedAppsSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(allowedAppsSettings);
  const toast = useToast();

  const styles = useMemo(
    () => ({
      message: {
        color: theme.colors.foregroundMuted,
        fontSize: 13,
        lineHeight: 18,
      },
      error: {
        color: theme.colors.statusDanger,
        fontSize: 13,
        lineHeight: 18,
      },
      container: {
        gap: 16,
      },
    }),
    [theme],
  );

  if (settings.status === "loading") {
    return (
      <SettingsSection title="已总是允许的应用">
        <SettingsCard>
          <SettingsRow label="正在读取授权列表…">
            <Text style={styles.message}>请稍候</Text>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    );
  }

  if (settings.status === "error") {
    return (
      <SettingsSection title="已总是允许的应用">
        <SettingsCard>
          <SettingsAction
            label="无法读取授权列表"
            hint={settings.error}
            actionLabel="重试"
            onPress={() => {
              void settings.reload();
            }}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }

  if (settings.status === "invalid") {
    return (
      <SettingsSection title="已总是允许的应用">
        <SettingsCard>
          <SettingsAction
            label="授权列表数据格式异常"
            hint={settings.error}
            actionLabel="重置为空"
            disabled={settings.saving}
            onPress={() => {
              void settings.reset().then((ok) => {
                if (ok) {
                  toast.show("已重置授权列表", { variant: "success" });
                } else {
                  toast.error("重置失败，请重试");
                }
              });
            }}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }

  const apps = normalizeAllowedApps(settings.values.apps);

  const handleRevoke = async (appName: string) => {
    const nextApps = removeAllowedApp(apps, appName);
    const saved = await settings.save({ apps: nextApps }, settings.revision);
    if (saved) {
      toast.show(`已撤销“${appName}”的总是允许授权`, { variant: "success" });
    } else {
      toast.error(settings.saveError ?? "撤销失败，请重试");
    }
  };

  const handleClearAll = async () => {
    const saved = await settings.save({ apps: [] }, settings.revision);
    if (saved) {
      toast.show("已清空全部应用授权", { variant: "success" });
    } else {
      toast.error(settings.saveError ?? "清空失败，请重试");
    }
  };

  return (
    <View style={styles.container}>
      <SettingsSection title="已总是允许的应用">
        <SettingsCard>
          {apps.length === 0 ? (
            <SettingsRow
              label="暂无已授权应用"
              hint="在 Computer Use 应用授权弹窗中点击“总是允许”后，应用会出现在这里。授权仅对单个应用有效，其他应用仍会弹窗确认。"
            />
          ) : (
            apps.map((appName) => (
              <SettingsAction
                key={appName}
                label={appName}
                hint="下次 Computer Use 操作该应用时将自动允许"
                actionLabel="撤销"
                disabled={settings.saving}
                onPress={() => {
                  void handleRevoke(appName);
                }}
              />
            ))
          )}
        </SettingsCard>
        {settings.saveError ? <Text style={styles.error}>{settings.saveError}</Text> : null}
      </SettingsSection>

      {apps.length > 1 ? (
        <SettingsSection title="批量管理">
          <SettingsCard>
            <SettingsAction
              label="清空全部已授权应用"
              hint="清空后，所有应用下次使用 Computer Use 时都会重新请求授权"
              actionLabel="全部清空"
              disabled={settings.saving}
              onPress={() => {
                void handleClearAll();
              }}
            />
          </SettingsCard>
        </SettingsSection>
      ) : null}
    </View>
  );
}
