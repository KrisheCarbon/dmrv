export interface KilnRunMetricSet {
  climapreneurs: number;
  kilnRuns: number;
  packed: number;
  delivered: number;
  mixed: number;
  applied: number;
  withSensorData: number;
  sensorAcceptable: number;
}

export interface KilnRunSiteStats extends KilnRunMetricSet {
  id: string;
  name: string;
  zoneName: string;
  climapreneurNames: string[];
}

export interface KilnRunPersonStats extends KilnRunMetricSet {
  id: string;
  name: string;
  status: string;
  sites: string[];
}

export interface KilnRunStats {
  overall: KilnRunMetricSet;
  sites: KilnRunSiteStats[];
  climapreneurs: KilnRunPersonStats[];
  sensorRule: string;
}
