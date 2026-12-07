package handler

import (
	"net/http"

	"caorushizi.cn/mediago/internal/api/dto"
	"caorushizi.cn/mediago/internal/core"
	"caorushizi.cn/mediago/internal/i18n"
	"caorushizi.cn/mediago/internal/logger"
	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
)

// TaskHandler exposes read-only runtime task queue progress endpoints.
type TaskHandler struct {
	queue *core.TaskQueue
}

// NewTaskHandler creates a TaskHandler.
func NewTaskHandler(queue *core.TaskQueue) *TaskHandler {
	return &TaskHandler{queue: queue}
}

// Get retrieves runtime progress for a task ID.
func (h *TaskHandler) Get(c *gin.Context) {
	id := c.Param("id")

	task, ok := h.queue.GetTask(core.TaskID(id))
	if !ok {
		logger.Warn("Task not found",
			zap.String("id", id),
			zap.String("clientIP", c.ClientIP()))
		writeTaskNotFound(c)
		return
	}

	c.JSON(http.StatusOK, dto.SuccessResponse{
		Success: true,
		Code:    http.StatusOK,
		Message: i18n.T(c, i18n.MsgOK),
		Data:    task,
	})
}

// List retrieves all runtime task statuses.
func (h *TaskHandler) List(c *gin.Context) {
	tasks := h.queue.GetAllTasks()

	c.JSON(http.StatusOK, dto.SuccessResponse{
		Success: true,
		Code:    http.StatusOK,
		Message: i18n.T(c, i18n.MsgOK),
		Data: dto.TaskListResponse{
			Tasks: tasks,
			Total: len(tasks),
		},
	})
}
