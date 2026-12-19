import type { ExternalPluginConfig } from "@windy/interfaces";

const config: ExternalPluginConfig = {
  name: "windy-plugin-aer",
  version: "0.1.0",
  title: "AER Surf",
  description: "Saved surf spots, primary swell, historical conditions, and forecast alerts.",
  icon: "🌊",
  author: "AER",
  repository: "https://github.com/garthtrickett/aer-wind-map",
  desktopUI: "rhpane",
  desktopWidth: 540,
  mobileUI: "small",
  routerPath: "/aer-surf",
  addToContextmenu: true,
  listenToSingleclick: true,
  private: true,
};

export default config;
