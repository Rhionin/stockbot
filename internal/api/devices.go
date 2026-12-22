package api

import (
	"encoding/json"

	"github.com/Rhionin/stockbot/internal/auth"
)

// CompletePairingRequest is POST /api/devices/pair/complete.
type CompletePairingRequest struct {
	Code  string      `json:"code"`
	Label string      `json:"label,omitempty"`
	Hub   *PairingHub `json:"hub,omitempty"`
}

// PairingHub says what kind of hub is pairing and which build it runs.
type PairingHub struct {
	Kind    string `json:"kind" tstype:"'pi_hub' | 'box_hub' | 'esp32_scanner'"`
	Version string `json:"version"`
	BootID  string `json:"bootId"`
}

// CompletePairingResponse answers POST /api/devices/pair/complete. config and
// heartbeatSeconds are set for hubs only; both are left out for a device that
// is not a hub.
type CompletePairingResponse struct {
	DeviceID         string                `json:"deviceId"`
	Label            string                `json:"label,omitempty"`
	Token            string                `json:"token"`
	HouseholdName    string                `json:"householdName,omitempty"`
	Config           *auth.DeviceHubConfig `json:"config,omitempty"`
	HeartbeatSeconds int                   `json:"heartbeatSeconds,omitzero" tstype:"60"`
}

// UpdateDeviceRequest is PATCH /api/devices/{id}. name is the older spelling of label.
type UpdateDeviceRequest struct {
	Label                   *string `json:"label,omitempty"`
	Name                    *string `json:"name,omitempty"`
	DefaultDirection        *string `json:"defaultDirection,omitempty" tstype:"'stock_in' | 'stock_out'"`
	InactivityRevertSeconds *int    `json:"inactivityRevertSeconds,omitempty"`
	CommitMode              *string `json:"commitMode,omitempty" tstype:"'queue' | 'immediate'"`
}

// DeviceListResponse answers GET /api/devices.
type DeviceListResponse struct {
	Devices []auth.DeviceView `json:"devices"`
}

// DeviceScanRequest is the single-scan body of POST /api/device/scans.
type DeviceScanRequest struct {
	ID        string          `json:"id"`
	Barcode   string          `json:"barcode,omitempty"`
	ScannedAt json.RawMessage `json:"scannedAt,omitempty" tstype:"string,optional"`
	Direction *string         `json:"direction,omitempty" tstype:"ScanDirection"`
	UnitCount int             `json:"unitCount,omitzero"`
	Heartbeat bool            `json:"heartbeat,omitzero"`
	AgeMs     *int64          `json:"ageMs,omitempty"`
	BootID    string          `json:"bootId,omitempty"`
}

// DeviceScanBatchItem is one scan inside a batch body.
type DeviceScanBatchItem struct {
	ID        string          `json:"id"`
	Barcode   string          `json:"barcode,omitempty"`
	ScannedAt json.RawMessage `json:"scannedAt,omitempty" tstype:"string,optional"`
	Direction *string         `json:"direction,omitempty" tstype:"ScanDirection"`
	UnitCount int             `json:"unitCount,omitzero"`
	AgeMs     *int64          `json:"ageMs,omitempty"`
	BootID    string          `json:"bootId,omitempty"`
}

// DeviceScanBatchRequest is the batch body of POST /api/device/scans. A body
// is a batch when it has scans; scans together with id is a validation error.
type DeviceScanBatchRequest struct {
	Scans        []DeviceScanBatchItem `json:"scans"`
	DroppedCount int                   `json:"droppedCount,omitzero"`
}

// DeviceScanResponse answers a single-scan POST /api/device/scans. It has the
// fields of auth.ScanResult; status is accepted where a batch item says created.
type DeviceScanResponse struct {
	ID          string  `json:"id"`
	Status      string  `json:"status" tstype:"'accepted' | 'duplicate'"`
	Code        string  `json:"code,omitempty"`
	Cursor      string  `json:"cursor,omitempty"`
	ScanID      string  `json:"scanId,omitempty"`
	Message     string  `json:"-"`
	ScanStatus  string  `json:"scanStatus,omitempty" tstype:"'queued' | 'committed' | 'flagged'"`
	Known       *bool   `json:"known,omitempty"`
	ProductName *string `json:"productName,omitempty"`
	Barcode     string  `json:"barcode,omitempty"`
	Direction   string  `json:"direction,omitempty" tstype:"ScanDirection"`
	QueuedCount *int    `json:"queuedCount,omitempty"`
	OnHand      *int    `json:"onHand,omitempty"`
	Delta       *int    `json:"delta,omitempty"`
	Backfilled  *bool   `json:"backfilled,omitempty"`
}

// NewDeviceScanResponse is r as the single-scan answer.
func NewDeviceScanResponse(r auth.ScanResult) DeviceScanResponse {
	return DeviceScanResponse(r)
}

// DeviceScanBatchResponse answers a batch POST /api/device/scans.
type DeviceScanBatchResponse struct {
	Results []auth.ScanResult    `json:"results"`
	Config  auth.DeviceHubConfig `json:"config"`
}

// DeviceHeartbeatRequest is POST /api/device/heartbeat.
type DeviceHeartbeatRequest struct {
	Version      string                       `json:"version"`
	BootID       string                       `json:"bootId"`
	UptimeS      int                          `json:"uptimeS"`
	Queued       int                          `json:"queued"`
	DroppedCount int                          `json:"droppedCount,omitzero"`
	ClockSynced  bool                         `json:"clockSynced"`
	Rollback     bool                         `json:"rollback,omitzero"`
	BatteryPct   *int                         `json:"batteryPct,omitempty"`
	Charging     *bool                        `json:"charging,omitempty"`
	Diagnostics  []auth.DeviceDiagnosticInput `json:"diagnostics,omitempty"`
}

// DeviceHeartbeatResponse answers POST /api/device/heartbeat.
type DeviceHeartbeatResponse struct {
	ServerTime          string               `json:"serverTime"`
	Config              auth.DeviceHubConfig `json:"config"`
	HeartbeatSeconds    int                  `json:"heartbeatSeconds" tstype:"60"`
	RotateToken         bool                 `json:"rotateToken"`
	DiagnosticsAccepted bool                 `json:"diagnosticsAccepted"`
}

// RotatedDeviceToken answers POST /api/device/token/rotate.
type RotatedDeviceToken struct {
	Token      string `json:"token"`
	GraceUntil string `json:"graceUntil,omitempty"`
}
