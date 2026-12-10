// Custom FreeConnect BLE GATT Service & Characteristic UUIDs.
// Only devices explicitly advertising this service UUID are queried as FreeConnect nodes.
export const FREECONNECT_GATT_SERVICE_UUID = '0000fc01-0000-1000-8000-00805f9b34fb';
export const FREECONNECT_GATT_TX_UUID = '0000fc02-0000-1000-8000-00805f9b34fb';
export const FREECONNECT_GATT_RX_UUID = '0000fc03-0000-1000-8000-00805f9b34fb';

interface BluetoothRemoteGATTCharacteristicLike {
  value?: DataView;
  startNotifications: () => Promise<BluetoothRemoteGATTCharacteristicLike>;
  addEventListener: (type: string, listener: (e: Event) => void) => void;
  writeValueWithResponse?: (value: BufferSource) => Promise<void>;
  writeValue: (value: BufferSource) => Promise<void>;
}

interface BluetoothRemoteGATTServiceLike {
  getCharacteristic: (uuid: string) => Promise<BluetoothRemoteGATTCharacteristicLike>;
}

interface BluetoothRemoteGATTServerLike {
  connected: boolean;
  connect: () => Promise<BluetoothRemoteGATTServerLike>;
  disconnect: () => void;
  getPrimaryService: (uuid: string) => Promise<BluetoothRemoteGATTServiceLike>;
}

interface BluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: BluetoothRemoteGATTServerLike;
  addEventListener: (type: string, listener: () => void) => void;
}

interface NavigatorBluetoothLike {
  requestDevice: (options: {
    filters: Array<{ services: string[] }>;
    optionalServices?: string[];
  }) => Promise<BluetoothDeviceLike>;
  getAvailability?: () => Promise<boolean>;
}

export interface BluetoothConnection {
  deviceId: string;
  deviceName: string;
  sendFrame: (payload: string) => Promise<void>;
  disconnect: () => void;
}

export async function isBluetoothAdapterAvailable(): Promise<boolean> {
  const nav = navigator as unknown as { bluetooth?: NavigatorBluetoothLike };
  if (!nav.bluetooth) return false;
  if (typeof nav.bluetooth.getAvailability === 'function') {
    try {
      return await nav.bluetooth.getAvailability();
    } catch {
      return true;
    }
  }
  return true;
}

export async function connectFreeConnectBluetoothDevice(
  onIncomingFrame: (frameJson: string, deviceId: string) => void,
  onDisconnect: (deviceId: string) => void
): Promise<BluetoothConnection> {
  const nav = navigator as unknown as { bluetooth?: NavigatorBluetoothLike };
  if (!nav.bluetooth) {
    throw new Error('Web Bluetooth API is not supported on this browser/platform.');
  }

  // Strictly filter by FreeConnect GATT service UUID so unrelated Bluetooth devices
  // (headphones, speakers, TVs) are never misrepresented as FreeConnect peers.
  const device = await nav.bluetooth.requestDevice({
    filters: [{ services: [FREECONNECT_GATT_SERVICE_UUID] }],
    optionalServices: [FREECONNECT_GATT_SERVICE_UUID],
  });

  if (!device.gatt) {
    throw new Error('Selected Bluetooth device does not expose a GATT server.');
  }

  const server = await device.gatt.connect();
  const service = await server.getPrimaryService(FREECONNECT_GATT_SERVICE_UUID);
  const txChar = await service.getCharacteristic(FREECONNECT_GATT_TX_UUID);
  const rxChar = await service.getCharacteristic(FREECONNECT_GATT_RX_UUID);

  let rxBuffer = '';
  const decoder = new TextDecoder();

  await rxChar.startNotifications();
  rxChar.addEventListener('characteristicvaluechanged', (event: Event) => {
    const target = event.target as unknown as BluetoothRemoteGATTCharacteristicLike;
    if (!target.value) return;
    rxBuffer += decoder.decode(target.value);
    const lines = rxBuffer.split('\n');
    rxBuffer = lines.pop() || '';
    for (const line of lines) {
      if (line.trim()) {
        onIncomingFrame(line.trim(), device.id);
      }
    }
  });

  device.addEventListener('gattserverdisconnected', () => {
    onDisconnect(device.id);
  });

  const encoder = new TextEncoder();

  return {
    deviceId: device.id,
    deviceName: device.name || `BLE Node ${device.id.slice(0, 6)}`,
    async sendFrame(payload: string) {
      const bytes = encoder.encode(payload + '\n');
      const mtuChunkSize = 180;
      for (let i = 0; i < bytes.length; i += mtuChunkSize) {
        const chunk = bytes.slice(i, i + mtuChunkSize);
        if (txChar.writeValueWithResponse) {
          await txChar.writeValueWithResponse(chunk);
        } else {
          await txChar.writeValue(chunk);
        }
      }
    },
    disconnect() {
      if (server.connected) {
        server.disconnect();
      }
    },
  };
}
