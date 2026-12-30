export interface NavLink {
  href: string;
  label: string;
  /** Match only the exact path — used for section overview routes. */
  exact?: boolean;
}

export interface NavGroupConfig {
  type: "group";
  label: string;
  icon: string;
  prefix: string;
  children: NavLink[];
}

export interface NavItemConfig {
  type: "item";
  href: string;
  label: string;
  icon: string;
}

export type NavEntry = NavItemConfig | NavGroupConfig;

export const MAIN_NAV: NavEntry[] = [
  {
    type: "item",
    href: "/",
    label: "Dashboard",
    icon: "/icons/overview.svg",
  },
  {
    type: "item",
    href: "/map",
    label: "Stats",
    icon: "/icons/stats.svg",
  },
  {
    type: "item",
    href: "/kiln-stats",
    label: "Kiln stats",
    icon: "/icons/stats.svg",
  },
  {
    type: "group",
    label: "Network",
    icon: "/icons/network.svg",
    prefix: "/network",
    children: [
      { href: "/network", label: "Overview", exact: true },
      { href: "/network/zones", label: "Zones" },
      { href: "/network/kontikkis", label: "Kontikkis" },
      { href: "/network/clusters", label: "Clusters" },
      { href: "/network/partners", label: "Partners" },
      { href: "/network/supervisors", label: "Supervisors" },
      { href: "/network/climapreneurs", label: "Climapreneurs" },
      { href: "/network/farmers", label: "Farmers" },
      { href: "/network/soil-tests", label: "Soil samples" },
    ],
  },
  {
    type: "group",
    label: "Biochar",
    icon: "/icons/biochar.svg",
    prefix: "/biochar",
    children: [
      { href: "/biochar", label: "Overview", exact: true },
      { href: "/biochar/biomass-collection", label: "Biomass collection" },
      { href: "/biochar/production", label: "Kiln runs" },
      { href: "/biochar/production-batches", label: "Production batches" },
      { href: "/biochar/samples", label: "Sample" },
      { href: "/biochar/mixing", label: "Mixing" },
      { href: "/biochar/application", label: "Application" },
      { href: "/biochar/fuel", label: "Fuel" },
      { href: "/biochar/feedstock", label: "Feedstock" },
      { href: "/biochar/sensor-data", label: "Sensor data" },
      { href: "/biochar/hardware-testing", label: "Hardware testing" },
      { href: "/biochar/teltonika-testing", label: "Teltonika testing" },
    ],
  },
  {
    type: "group",
    label: "Operations",
    icon: "/icons/intents.svg",
    prefix: "/operations",
    children: [
      { href: "/operations", label: "Overview", exact: true },
      { href: "/operations/trainings", label: "Trainings" },
      { href: "/operations/online-trainings", label: "Online trainings" },
      { href: "/operations/inspections", label: "Inspections" },
      { href: "/operations/intents", label: "Intents" },
      { href: "/operations/queries", label: "Queries" },
      { href: "/operations/updates", label: "Updates" },
    ],
  },
  {
    type: "item",
    href: "/carbon",
    label: "Carbon",
    icon: "/icons/carbon.svg",
  },
  {
    type: "item",
    href: "/verification-reports",
    label: "Verification Reports",
    icon: "/icons/verification.svg",
  },
  {
    type: "item",
    href: "/payments",
    label: "Payments",
    icon: "/icons/payments.svg",
  },
  {
    type: "item",
    href: "/users",
    label: "Users",
    icon: "/icons/users.svg",
  },
];

/** Flat list of all module links — useful for dashboard cards. */
export const DASHBOARD_SECTIONS = [
  {
    key: "stats",
    title: "Stats",
    description: "Farmer totals by cluster, climapreneur, and supervisor, with a map of farm GPS points.",
    href: "/map",
    links: [{ href: "/map", label: "Open stats" }],
  },
  {
    key: "kiln-stats",
    title: "Kiln stats",
    description:
      "Kiln runs by site: climapreneurs, packing, delivery, mixing, application, and Rainbow sensor acceptance.",
    href: "/kiln-stats",
    links: [{ href: "/kiln-stats", label: "Open kiln stats" }],
  },
  {
    key: "network",
    title: "Network",
    description: "Zones, partners, clusters, farmers, and field teams.",
    href: "/network",
    links: MAIN_NAV.find(
      (n): n is NavGroupConfig => n.type === "group" && n.label === "Network",
    )!.children,
  },
  {
    key: "biochar",
    title: "Biochar",
    description: "Biomass collection, kiln runs, production batches, samples, mixing, application, feedstock, sensor data, hardware testing, and Teltonika testing.",
    href: "/biochar",
    links: MAIN_NAV.find(
      (n): n is NavGroupConfig => n.type === "group" && n.label === "Biochar",
    )!.children,
  },
  {
    key: "operations",
    title: "Operations",
    description: "Trainings, online trainings, inspections, intents, and field updates.",
    href: "/operations",
    links: MAIN_NAV.find(
      (n): n is NavGroupConfig =>
        n.type === "group" && n.label === "Operations",
    )!.children,
  },
  {
    key: "carbon",
    title: "Carbon",
    description: "Credits, removals, and MRV reporting.",
    href: "/carbon",
    links: [{ href: "/carbon", label: "Overview" }],
  },
  {
    key: "verification-reports",
    title: "Verification Reports",
    description: "CSI C-Sink download and the Rainbow credit package.",
    href: "/verification-reports",
    links: [
      { href: "/verification-reports", label: "Download" },
      { href: "/verification-reports/rainbow", label: "Rainbow estimate" },
    ],
  },
  {
    key: "payments",
    title: "Payments",
    description:
      "A live ledger of what each climapreneur and supervisor under a cluster has earned, been paid, and is still owed.",
    href: "/payments",
    links: [{ href: "/payments", label: "Open payments" }],
  },
  {
    key: "users",
    title: "Users",
    description: "Admins, managers, supervisors, and climapreneur accounts.",
    href: "/users",
    links: [{ href: "/users", label: "Manage users" }],
  },
] as const;
