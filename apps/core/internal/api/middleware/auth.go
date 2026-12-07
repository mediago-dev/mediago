package middleware

import (
	"crypto/subtle"
	"net/http"
	"strings"

	"caorushizi.cn/mediago/internal/api/dto"
	"caorushizi.cn/mediago/internal/api/handler"
	"caorushizi.cn/mediago/internal/i18n"
	"caorushizi.cn/mediago/internal/logger"
	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
)

// AuthMiddleware creates a Gin middleware that validates apiKey from request
// headers (X-API-Key / Authorization: Bearer) or, for EventSource & media
// streaming endpoints only, the ?token= query parameter.
func AuthMiddleware(confStore handler.ConfigStore) gin.HandlerFunc {
	whitelist := map[string]bool{
		"/healthy":               true,
		"/api/auth/setup":        true,
		"/api/auth/signin":       true,
		"/api/auth/status":       true,
		"/mcp":                   true,
		"/manifest.json":         true,
		"/service-worker.js":     true,
		"/apple-touch-icon.png":  true,
		"/icon-192.png":          true,
		"/icon-512.png":          true,
		"/icon-192-maskable.png": true,
		"/icon-512-maskable.png": true,
	}

	return func(c *gin.Context) {
		path := c.Request.URL.Path

		storedKey, _ := confStore.Get("apiKey").(string)
		// Only the setup UI, health/status and independently authenticated MCP
		// remain available before initialization. No business API is fail-open.
		initializationEndpoint := path == "/api/auth/setup" || path == "/api/auth/signin" || path == "/api/auth/status"
		if storedKey == "" && !initializationEndpoint && (strings.HasPrefix(path, "/api/") || strings.HasPrefix(path, "/videos/")) {
			c.AbortWithStatusJSON(http.StatusUnauthorized, dto.ErrorResponse{
				Success: false, Code: http.StatusUnauthorized, Message: i18n.T(c, i18n.MsgUnauthorized),
			})
			return
		}

		// Public static shell & bridge routes. Business APIs (/api/v1/, /videos/)
		// are intentionally NOT whitelisted when authentication is enabled.
		if whitelist[path] ||
			strings.HasPrefix(path, "/api/bridge/") ||
			strings.HasPrefix(path, "/player") ||
			strings.HasPrefix(path, "/assets/") ||
			path == "/favicon.ico" ||
			path == "/" {
			c.Next()
			return
		}

		// SPA frontend routes (non-API, non-video paths without dots are client-side routes)
		if !strings.HasPrefix(path, "/api/") && !strings.HasPrefix(path, "/videos/") && !strings.Contains(path, ".") {
			c.Next()
			return
		}

		if storedKey == "" {
			c.AbortWithStatus(http.StatusUnauthorized)
			return
		}

		token := extractToken(c, path)
		if token == "" {
			logger.Warn("Auth: missing token", zap.String("path", path), zap.String("clientIP", c.ClientIP()))
			c.AbortWithStatusJSON(http.StatusUnauthorized, dto.ErrorResponse{
				Success: false,
				Code:    http.StatusUnauthorized,
				Message: i18n.T(c, i18n.MsgUnauthorized),
			})
			return
		}

		if subtle.ConstantTimeCompare([]byte(token), []byte(storedKey)) != 1 {
			logger.Warn("Auth: invalid token", zap.String("path", path), zap.String("clientIP", c.ClientIP()))
			c.AbortWithStatusJSON(http.StatusUnauthorized, dto.ErrorResponse{
				Success: false,
				Code:    http.StatusUnauthorized,
				Message: i18n.T(c, i18n.MsgUnauthorized),
			})
			return
		}

		c.Next()
	}
}

// extractToken gets the API key from request headers, or query param on SSE /
// video streaming paths where browsers cannot attach custom headers.
func extractToken(c *gin.Context, path string) string {
	if key := c.GetHeader("X-API-Key"); key != "" {
		return key
	}

	auth := c.GetHeader("Authorization")
	if strings.HasPrefix(auth, "Bearer ") {
		return strings.TrimPrefix(auth, "Bearer ")
	}

	if path == "/api/events" || strings.HasPrefix(path, "/videos/") {
		return c.Query("token")
	}
	return ""
}
