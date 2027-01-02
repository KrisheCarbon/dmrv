import React, { useEffect, useState } from "react";
import { useFonts } from "expo-font";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { View, ActivityIndicator, AppState, type AppStateStatus } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { colors } from "./constants/theme";
import {
  refreshSessionIfNeeded,
  restoreSession,
  subscribeAuth,
  type StoredAuthUser,
} from "./services/cognitoSession";
import { assertActiveAccount } from "./services/auth";
import { getDb } from "./database/db";
import { syncTrustedClock } from "./services/clockSync";
import { initISTClock } from "./services/trustedtime";
import { startSyncListener,
  stopSyncListener,
  processSyncQueue
} from "./services/syncService";
import {
  startFieldDeviceRecovery,
  stopFieldDeviceRecovery,
} from "./services/fieldDeviceRecovery";
import { autoSubmitPendingFieldEntries } from "./services/autoSubmitPendingEntries";
import { startLocationCache, stopLocationCache } from "./services/locationCache";
import { applyExpoUpdateIfAvailable } from "./utils/applyExpoUpdate";
import LoginScreen from "./screens/LoginScreen";
import HomeScreen from "./screens/HomeScreen";
import FarmersNetworkScreen from "./screens/FarmersNetworkScreen";
import NewFarmerOnboardingScreen from "./screens/NewFarmerOnboardingScreen";
import NewFarmerProgressScreen from "./screens/NewFarmerProgressScreen";
import FieldFormScreen from "./screens/FieldFormScreen";
import ConsentFormScreen from "./screens/ConsentFormScreen";
import SoilTestFormScreen from "./screens/SoilTestFormScreen";
import SoilSamplesInboxScreen from "./screens/SoilSamplesInboxScreen";
import NetworkEntriesScreen from "./screens/NetworkEntriesScreen";
import SoilSampleReceiveScreen from "./screens/SoilSampleReceiveScreen";
import SoilReportUploadScreen from "./screens/SoilReportUploadScreen";
import FarmerDashboardScreen from "./screens/FarmerDashboardScreen";
import DashboardHubScreen from "./screens/DashboardHubScreen";
import PaymentsScreen from "./screens/PaymentsScreen";
import TrainingsScreen from "./screens/TrainingsScreen";
import InspectionsScreen from "./screens/InspectionsScreen";
import ProductionBatchSampleScreen from "./screens/ProductionBatchSampleScreen";
import SiteCompositeSampleScreen from "./screens/SiteCompositeSampleScreen";
import UpdatesScreen from "./screens/UpdatesScreen";
import DashboardModuleScreen from "./screens/DashboardModuleScreen";
import FieldActivityScreen from "./screens/FieldActivityScreen";
import AddFarmerScreen from "./screens/AddFarmerScreen";
import EditFarmerScreen from "./screens/EditFarmerScreen";
import FarmerDetailScreen from "./screens/FarmerDetailScreen";
import MyNetworkScreen from "./screens/MyNetworkScreen";
import PyrolysisDashboardScreen from "./screens/PyrolysisDashboardScreen";
import PyrolysisSelectKontikkisScreen from "./screens/PyrolysisSelectKontikkisScreen";
import PyrolysisSessionScreen from "./screens/PyrolysisSessionScreen";
import PyrolysisKontikkiWorkflowScreen from "./screens/PyrolysisKontikkiWorkflowScreen";
import MixingDashboardScreen from "./screens/MixingDashboardScreen";
import MixingEntryScreen from "./screens/MixingEntryScreen";
import PackingDashboardScreen from "./screens/PackingDashboardScreen";
import PackingBagScreen from "./screens/PackingBagScreen";
import OnSiteStoreScreen from "./screens/OnSiteStoreScreen";
import BagTransportScreen from "./screens/BagTransportScreen";
import ApplicationDashboardScreen from "./screens/ApplicationDashboardScreen";
import ApplicationEntryScreen from "./screens/ApplicationEntryScreen";
import BiomassCollectionDashboardScreen from "./screens/BiomassCollectionDashboardScreen";
import BiomassCollectionEntryScreen from "./screens/BiomassCollectionEntryScreen";
import KilnSelectKontikkiScreen from "./screens/KilnSelectKontikkiScreen";
import KilnScannerScreen from "./screens/KilnScannerScreen";
import KilnDashboardScreen from "./screens/KilnDashboardScreen";
import KilnSavedBatchesScreen from "./screens/KilnSavedBatchesScreen";
import KilnSensorSettingsScreen from "./screens/KilnSensorSettingsScreen";
import PhotoWatermarkProcessor from "./components/PhotoWatermarkProcessor";
import DeveloperOptionsBlock from "./components/DeveloperOptionsBlock";
import ScreenshotBoardScreen from "./screens/ScreenshotBoardScreen";
import { installScreenshotSession, seedScreenshotRecords } from "./screenshots/seed";
import ErrorBoundary from "./components/ErrorBoundary";
import { isDeveloperOptionsEnabled } from "./modules/developer-options";

import type { ComponentType } from "react";

// Opens the SQLite connection and runs schema migrations immediately on app start.
void getDb();

const Stack = createNativeStackNavigator();
const AuthStack = createNativeStackNavigator();

// Screen components are gradually gaining strict navigation types.
const screen = (Component: ComponentType<unknown>) => Component as ComponentType<object>;

function MainStack() {
  return (
    // React Navigation types lag behind React 19 — safe at runtime.
    // @ts-expect-error navigator children typing
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      {process.env.EXPO_PUBLIC_SCREENSHOTS === "1" ? (
        <Stack.Screen name="ScreenshotBoard" component={screen(ScreenshotBoardScreen)} />
      ) : null}
      <Stack.Screen name="Home" component={screen(HomeScreen)} />
      <Stack.Screen
        name="FarmersNetwork"
        component={screen(FarmersNetworkScreen)}
      />
      <Stack.Screen
        name="NewFarmerOnboarding"
        component={screen(NewFarmerOnboardingScreen)}
      />
      <Stack.Screen
        name="NewFarmerProgress"
        component={screen(NewFarmerProgressScreen)}
      />
      <Stack.Screen name="FieldForm" component={screen(FieldFormScreen)} />
      <Stack.Screen name="ConsentForm" component={screen(ConsentFormScreen)} />
      <Stack.Screen name="SoilTestForm" component={screen(SoilTestFormScreen)} />
      <Stack.Screen name="NetworkEntries" component={screen(NetworkEntriesScreen)} />
      <Stack.Screen
        name="SoilSamplesInbox"
        component={screen(SoilSamplesInboxScreen)}
      />
      <Stack.Screen
        name="SoilSampleReceive"
        component={screen(SoilSampleReceiveScreen)}
      />
      <Stack.Screen
        name="SoilReportUpload"
        component={screen(SoilReportUploadScreen)}
      />
      <Stack.Screen
        name="FarmerDashboard"
        component={screen(FarmerDashboardScreen)}
      />
      <Stack.Screen
        name="DashboardHub"
        component={screen(DashboardHubScreen)}
      />
      <Stack.Screen name="Payments" component={screen(PaymentsScreen)} />
      <Stack.Screen name="Trainings" component={screen(TrainingsScreen)} />
      <Stack.Screen name="Inspections" component={screen(InspectionsScreen)} />
      <Stack.Screen name="SiteCompositeSample" component={screen(SiteCompositeSampleScreen)} />
      <Stack.Screen name="ProductionBatchSample" component={screen(ProductionBatchSampleScreen)} />
      <Stack.Screen name="Updates" component={screen(UpdatesScreen)} />
      <Stack.Screen
        name="DashboardModule"
        component={screen(DashboardModuleScreen)}
      />
      <Stack.Screen
        name="FieldActivity"
        component={screen(FieldActivityScreen)}
      />
      <Stack.Screen name="AddFarmer" component={screen(AddFarmerScreen)} />
      <Stack.Screen name="FarmerDetail" component={screen(FarmerDetailScreen)} />
      <Stack.Screen name="EditFarmer" component={screen(EditFarmerScreen)} />
      <Stack.Screen name="MyNetwork" component={screen(MyNetworkScreen)} />
      <Stack.Screen
        name="PyrolysisDashboard"
        component={screen(PyrolysisDashboardScreen)}
      />
      <Stack.Screen
        name="PyrolysisSelectKontikkis"
        component={screen(PyrolysisSelectKontikkisScreen)}
      />
      <Stack.Screen
        name="PyrolysisSession"
        component={screen(PyrolysisSessionScreen)}
      />
      <Stack.Screen
        name="PyrolysisKontikkiWorkflow"
        component={screen(PyrolysisKontikkiWorkflowScreen)}
      />
      <Stack.Screen
        name="MixingDashboard"
        component={screen(MixingDashboardScreen)}
      />
      <Stack.Screen name="MixingEntry" component={screen(MixingEntryScreen)} />
      <Stack.Screen
        name="PackingDashboard"
        component={screen(PackingDashboardScreen)}
      />
      <Stack.Screen name="PackingBag" component={screen(PackingBagScreen)} />
      <Stack.Screen name="OnSiteStore" component={screen(OnSiteStoreScreen)} />
      <Stack.Screen name="BagTransport" component={screen(BagTransportScreen)} />
      <Stack.Screen
        name="ApplicationDashboard"
        component={screen(ApplicationDashboardScreen)}
      />
      <Stack.Screen
        name="ApplicationEntry"
        component={screen(ApplicationEntryScreen)}
      />
      <Stack.Screen
        name="BiomassCollectionDashboard"
        component={screen(BiomassCollectionDashboardScreen)}
      />
      <Stack.Screen
        name="BiomassCollectionEntry"
        component={screen(BiomassCollectionEntryScreen)}
      />
      <Stack.Screen
        name="KilnSelectKontikki"
        component={screen(KilnSelectKontikkiScreen)}
      />
      <Stack.Screen name="KilnScanner" component={screen(KilnScannerScreen)} />
      <Stack.Screen name="KilnDashboard" component={screen(KilnDashboardScreen)} />
      <Stack.Screen
        name="KilnSavedBatches"
        component={screen(KilnSavedBatchesScreen)}
      />
      <Stack.Screen
        name="KilnSensorSettings"
        component={screen(KilnSensorSettingsScreen)}
      />
    </Stack.Navigator>
  );
}

export default function App() {
  const [session, setSession] = useState<StoredAuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [developerOptionsOn, setDeveloperOptionsOn] = useState(
    () => !__DEV__ && isDeveloperOptionsEnabled(),
  );

  const [fontsLoaded] = useFonts({
    SatoshiRegular: require("./assets/Satoshi_Complete/Fonts/OTF/Satoshi-Regular.otf"),
    SatoshiMedium: require("./assets/Satoshi_Complete/Fonts/OTF/Satoshi-Medium.otf"),
    SatoshiBold: require("./assets/Satoshi_Complete/Fonts/OTF/Satoshi-Bold.otf")
  });

  useEffect(() => {
    if (process.env.EXPO_PUBLIC_SCREENSHOTS !== "1") {
      void applyExpoUpdateIfAvailable();
    }

    const prepare = process.env.EXPO_PUBLIC_SCREENSHOTS === "1"
      ? installScreenshotSession().then(() => seedScreenshotRecords())
      : Promise.resolve();

    prepare.then(() => restoreSession()).then(async (nextSession) => {
      if (nextSession && !(await assertActiveAccount(nextSession.id))) {
        setSession(null);
        setLoading(false);
        return;
      }

      setSession(nextSession);

      if (nextSession && process.env.EXPO_PUBLIC_SCREENSHOTS !== "1") {
        initISTClock();
        void syncTrustedClock();
        void startLocationCache();
        startSyncListener();
        startFieldDeviceRecovery();
        void autoSubmitPendingFieldEntries(nextSession.id).finally(() => {
          processSyncQueue();
        });
      }

      setLoading(false);
    });

    const unsubscribe = subscribeAuth(async (newSession) => {
      if (newSession && !(await assertActiveAccount(newSession.id))) {
        setSession(null);
        stopSyncListener();
        stopFieldDeviceRecovery();
        stopLocationCache();
        return;
      }

      setSession(newSession);

      if (newSession) {
        initISTClock();
        void syncTrustedClock();
        void startLocationCache();
        startSyncListener();
        startFieldDeviceRecovery();
        void autoSubmitPendingFieldEntries(newSession.id).finally(() => {
          processSyncQueue();
        });
      } else {
        stopSyncListener();
        stopFieldDeviceRecovery();
        stopLocationCache();
      }
    });

    return () => {
      unsubscribe();
      stopSyncListener();
      stopFieldDeviceRecovery();
    };
  }, []);

  useEffect(() => {
    // Refresh the Cognito ID token when the phone wakes. A locked phone can
    // otherwise let it expire, and the next save looks like a forced logout.
    function handleAppStateChange(nextState: AppStateStatus) {
      if (nextState === "active") {
        void refreshSessionIfNeeded();
        void applyExpoUpdateIfAvailable();
      }
    }

    if (AppState.currentState === "active") {
      void refreshSessionIfNeeded();
    }

    const subscription = AppState.addEventListener("change", handleAppStateChange);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (__DEV__) return;

    function refresh(nextState: AppStateStatus) {
      if (nextState !== "active") return;
      setDeveloperOptionsOn(isDeveloperOptionsEnabled());
    }

    const subscription = AppState.addEventListener("change", refresh);
    return () => subscription.remove();
  }, []);

  if (!fontsLoaded) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: colors.white,
          paddingHorizontal: 32
        }}
      >
        <ActivityIndicator size="large" color={colors.brunswick} />
      </View>
    );
  }

  if (developerOptionsOn) {
    return (
      <SafeAreaProvider>
        <DeveloperOptionsBlock />
      </SafeAreaProvider>
    );
  }

  if (loading) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: colors.white,
          paddingHorizontal: 32
        }}
      >
        <ActivityIndicator size="large" color={colors.brunswick} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <PhotoWatermarkProcessor />
        <NavigationContainer>
          {!session ? (
            // @ts-expect-error navigator children typing
            <AuthStack.Navigator screenOptions={{ headerShown: false }}>
              <AuthStack.Screen name="Login" component={screen(LoginScreen)} />
            </AuthStack.Navigator>
          ) : (
            <MainStack />
          )}
        </NavigationContainer>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
