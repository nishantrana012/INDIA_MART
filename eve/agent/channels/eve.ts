import { eveChannel } from "eve/channels/eve";
import { localDev, none, vercelOidc } from "eve/channels/auth";

const authStrategies =
  process.env.NODE_ENV === "production"
    ? [vercelOidc(), localDev()]
    : [vercelOidc(), localDev(), none()];

export default eveChannel({
  auth: authStrategies,
});
