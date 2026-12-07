package handler

import (
	"errors"
	"net/http"

	"caorushizi.cn/mediago/internal/api/dto"
	"caorushizi.cn/mediago/internal/modules"
	"github.com/gin-gonic/gin"
)

type ModuleHandler struct{ manager *modules.Manager }

func NewModuleHandler(manager *modules.Manager) *ModuleHandler {
	return &ModuleHandler{manager: manager}
}

func (h *ModuleHandler) Register(group *gin.RouterGroup, writable bool) {
	status := func(c *gin.Context) {
		c.JSON(http.StatusOK, dto.SuccessResponse{Success: true, Code: http.StatusOK, Message: "OK", Data: h.manager.Status(writable)})
	}
	group.GET("", status)
	group.POST("/:id/:action", func(c *gin.Context) {
		if !writable {
			writeErrorResponse(c, http.StatusForbidden, "module_update_unauthorized", "module updates require an authenticated client")
			return
		}
		action := c.Param("action")
		if !moduleAction(c.Param("id"), action) {
			writeErrorResponse(c, http.StatusNotFound, "unknown_module_action", "unknown module operation")
			return
		}
		var req struct {
			Version string `json:"version"`
		}
		if action == "install" {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
			if err := c.ShouldBindJSON(&req); err != nil || req.Version == "" {
				writeErrorResponse(c, http.StatusBadRequest, "invalid_module_version", "a checked module version is required")
				return
			}
		}
		if err := h.manager.Start(c.Param("id"), action, req.Version); err != nil {
			code := http.StatusInternalServerError
			if errors.Is(err, modules.ErrBusy) || errors.Is(err, modules.ErrVersion) {
				code = http.StatusConflict
			}
			writeErrorResponse(c, code, "module_update_failed", err.Error())
			return
		}
		status(c)
	})
}

func moduleAction(id, action string) bool {
	return modules.Known(id) && (action == "check" || action == "install" || action == "restore" || (id == "yt-dlp" && action == "update"))
}
