package handler

import (
	"encoding/json"
	"net/http"
	"sort"

	"caorushizi.cn/mediago/internal/api/dto"
	"caorushizi.cn/mediago/internal/api/sse"
	"caorushizi.cn/mediago/internal/i18n"
	"caorushizi.cn/mediago/internal/logger"
	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
)

// ConfigStore is the interface that the config handler needs from the conf package.
type ConfigStore interface {
	Get(key string) any
	Set(key string, value any) error
	Update(partial map[string]any) error
	Store() any
}

type configStoreWrapper[T any] struct {
	get    func(string) any
	set    func(string, any) error
	update func(map[string]any) error
	store  func() any
}

func (w *configStoreWrapper[T]) Get(key string) any              { return w.get(key) }
func (w *configStoreWrapper[T]) Set(key string, value any) error { return w.set(key, value) }
func (w *configStoreWrapper[T]) Update(partial map[string]any) error {
	return w.update(partial)
}
func (w *configStoreWrapper[T]) Store() any { return w.store() }

// WrapConfStore wraps a *conf.Conf[T] into a ConfigStore interface.
func WrapConfStore[T any](c interface {
	Get(string) any
	Set(string, any) error
	Update(map[string]any) error
	Store() T
}) ConfigStore {
	return &configStoreWrapper[T]{
		get:    c.Get,
		set:    c.Set,
		update: c.Update,
		store:  func() any { return c.Store() },
	}
}

var allowedWritableConfigKeys = map[string]struct{}{
	"local":               {},
	"promptTone":          {},
	"proxy":               {},
	"useProxy":            {},
	"deleteSegments":      {},
	"openInNewWindow":     {},
	"blockAds":            {},
	"theme":               {},
	"useExtension":        {},
	"isMobile":            {},
	"maxRunner":           {},
	"language":            {},
	"showTerminal":        {},
	"privacy":             {},
	"downloadProxySwitch": {},
	"autoUpgrade":         {},
	"allowBeta":           {},
	"closeMainWindow":     {},
	"audioMuted":          {},
	"enableDocker":        {},
	"dockerUrl":           {},
	"enableMobilePlayer":  {},
	"apiKey":              {},
	"enableMcp":           {},
	"mcpToken":            {},
}

// ConfigHandler handles configuration-related endpoints.
type ConfigHandler struct {
	conf       ConfigStore
	hub        *sse.Hub
	enableAuth bool
}

// NewConfigHandler creates a ConfigHandler.
func NewConfigHandler(conf ConfigStore, hub *sse.Hub, enableAuth bool) *ConfigHandler {
	return &ConfigHandler{conf: conf, hub: hub, enableAuth: enableAuth}
}

func (h *ConfigHandler) isWritableKey(key string) bool {
	if _, ok := allowedWritableConfigKeys[key]; !ok {
		return false
	}
	// In authenticated server/Docker mode, apiKey is the server auth credential
	// and local is the fixed container download root.
	if h.enableAuth && (key == "apiKey" || key == "local") {
		return false
	}
	return true
}

func (h *ConfigHandler) isSensitiveBroadcastKey(key string) bool {
	return key == "passwordHash" || key == "mcpToken" || (h.enableAuth && key == "apiKey")
}

func redactStoreForClient(store any) any {
	raw, err := json.Marshal(store)
	if err != nil {
		return store
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		return store
	}
	delete(m, "passwordHash")
	return m
}

// GetStore returns the configuration with internal secrets (passwordHash) stripped.
func (h *ConfigHandler) GetStore(c *gin.Context) {
	store := redactStoreForClient(h.conf.Store())
	c.JSON(http.StatusOK, dto.SuccessResponse{
		Success: true,
		Code:    http.StatusOK,
		Message: i18n.T(c, i18n.MsgOK),
		Data:    store,
	})
}

// Update updates the configuration (partial update).
func (h *ConfigHandler) Update(c *gin.Context) {
	var req dto.UpdateConfigRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		logger.Warn("Invalid config update request",
			zap.String("clientIP", c.ClientIP()),
			zap.Error(err))
		writeInvalidRequest(c)
		return
	}

	keys := make([]string, 0, len(req))
	for key := range req {
		if !h.isWritableKey(key) {
			logger.Warn("Rejected disallowed config key update",
				zap.String("key", key),
				zap.String("clientIP", c.ClientIP()))
			writeInvalidRequest(c)
			return
		}
		keys = append(keys, key)
	}
	sort.Strings(keys)

	logger.Info("Config update request received", zap.Strings("keys", keys), zap.String("clientIP", c.ClientIP()))

	if err := h.conf.Update(req); err != nil {
		logger.Error("Failed to update config", zap.Error(err))
		writeInternalError(c)
		return
	}

	for key, value := range req {
		if h.isSensitiveBroadcastKey(key) {
			continue
		}
		h.hub.Broadcast("config-changed", map[string]any{"key": key, "value": value})
	}

	c.JSON(http.StatusOK, dto.SuccessResponse{
		Success: true,
		Code:    http.StatusOK,
		Message: i18n.T(c, i18n.MsgConfigUpdated),
		Data:    dto.UpdateConfigResponse{Message: i18n.T(c, i18n.MsgConfigUpdated)},
	})
}

// GetKey retrieves a single configuration value.
func (h *ConfigHandler) GetKey(c *gin.Context) {
	key := c.Param("key")
	if key == "passwordHash" {
		writeInvalidRequest(c)
		return
	}
	value := h.conf.Get(key)

	c.JSON(http.StatusOK, dto.SuccessResponse{
		Success: true,
		Code:    http.StatusOK,
		Message: i18n.T(c, i18n.MsgOK),
		Data:    value,
	})
}

// SetKey sets a single configuration value.
func (h *ConfigHandler) SetKey(c *gin.Context) {
	key := c.Param("key")
	if !h.isWritableKey(key) {
		writeInvalidRequest(c)
		return
	}

	var req dto.SetKeyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		writeInvalidRequest(c)
		return
	}

	if err := h.conf.Set(key, req.Value); err != nil {
		logger.Error("Failed to set config key", zap.String("key", key), zap.Error(err))
		writeInternalError(c)
		return
	}

	if !h.isSensitiveBroadcastKey(key) {
		h.hub.Broadcast("config-changed", map[string]any{"key": key, "value": req.Value})
	}

	c.JSON(http.StatusOK, dto.SuccessResponse{
		Success: true,
		Code:    http.StatusOK,
		Message: i18n.T(c, i18n.MsgConfigUpdated),
		Data:    dto.UpdateConfigResponse{Message: i18n.T(c, i18n.MsgConfigKeyUpdated, key)},
	})
}
