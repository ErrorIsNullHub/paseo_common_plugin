import { installListContinuation, type PluginClientLike } from "./client/web";

export default function contribute(client?: PluginClientLike) {
  return installListContinuation(client);
}
