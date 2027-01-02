import React, { useCallback, useRef, useState } from "react";
import { captureRawFieldPhoto } from "../services/photoWatermark";
import { isLiveQrScannerAvailable } from "../utils/liveQrScanner";
import { readQrCodeFromPhoto } from "../utils/readQrCode";

type ScannerModalComponent = React.ComponentType<{
  visible: boolean;
  title?: string;
  hint?: string;
  onClose: () => void;
  onScanned: (code: string) => void;
}>;

function loadScannerModal(): ScannerModalComponent | null {
  if (!isLiveQrScannerAvailable()) return null;
  try {
    return require("../components/QrScannerModal").default as ScannerModalComponent;
  } catch {
    return null;
  }
}

/**
 * Opens the live Expo QR scanner when this APK has expo-camera.
 * Older installed apps still take a photo and read the sticker from it.
 */
export function useQrScanner(options?: { title?: string; hint?: string }) {
  const [visible, setVisible] = useState(false);
  const resolverRef = useRef<((code: string | null) => void) | null>(null);
  const ScannerModal = loadScannerModal();

  const finish = useCallback((code: string | null) => {
    setVisible(false);
    const resolve = resolverRef.current;
    resolverRef.current = null;
    resolve?.(code);
  }, []);

  const scanQr = useCallback(async (): Promise<string | null> => {
    if (ScannerModal) {
      return new Promise((resolve) => {
        resolverRef.current = resolve;
        setVisible(true);
      });
    }

    const raw = await captureRawFieldPhoto({ includeBase64: true });
    if (!raw) return null;
    const code = await readQrCodeFromPhoto(raw.uri, raw.base64);
    if (!code) {
      throw new Error(
        "The photo was taken, but the sticker ID could not be read. Fill the frame with the QR and scan again.",
      );
    }
    return code;
  }, [ScannerModal]);

  const scanner = ScannerModal ? (
    <ScannerModal
      visible={visible}
      title={options?.title}
      hint={options?.hint}
      onClose={() => finish(null)}
      onScanned={(code) => finish(code)}
    />
  ) : null;

  return { scanQr, scanner, live: ScannerModal != null };
}
