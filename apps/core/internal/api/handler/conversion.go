package handler

import (
	"errors"
	"net/http"
	"strconv"

	"caorushizi.cn/mediago/internal/api/dto"
	"caorushizi.cn/mediago/internal/i18n"
	"caorushizi.cn/mediago/internal/logger"
	"caorushizi.cn/mediago/internal/service"
	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
)

// ConversionHandler handles conversion record endpoints.
type ConversionHandler struct {
	svc *service.ConversionService
}

// NewConversionHandler creates a ConversionHandler.
func NewConversionHandler(svc *service.ConversionService) *ConversionHandler {
	return &ConversionHandler{svc: svc}
}

// List retrieves conversion records with pagination.
func (h *ConversionHandler) List(c *gin.Context) {
	var req dto.ConversionPaginationReq
	if err := c.ShouldBindQuery(&req); err != nil {
		writeInvalidRequest(c)
		return
	}

	result, err := h.svc.GetConversions(req.Current, req.PageSize)
	if err != nil {
		logger.Error("Failed to get conversions", zap.Error(err))
		writeInternalError(c)
		return
	}

	c.JSON(http.StatusOK, dto.SuccessResponse{Success: true, Code: http.StatusOK, Message: i18n.T(c, i18n.MsgOK), Data: result})
}

// Create adds a conversion record.
func (h *ConversionHandler) Create(c *gin.Context) {
	var req dto.AddConversionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		writeInvalidRequest(c)
		return
	}

	conv, err := h.svc.AddConversion(&service.AddConversionInput{
		Name:         req.Name,
		Path:         req.Path,
		OutputFormat: req.OutputFormat,
		Quality:      req.Quality,
	})
	if err != nil {
		if errors.Is(err, service.ErrInvalidConversionFormat) ||
			errors.Is(err, service.ErrInvalidConversionQuality) ||
			errors.Is(err, service.ErrInvalidConversionInput) {
			writeInvalidRequest(c)
			return
		}
		logger.Error("Failed to add conversion", zap.Error(err))
		writeInternalError(c)
		return
	}

	c.JSON(http.StatusOK, dto.SuccessResponse{Success: true, Code: http.StatusOK, Message: i18n.T(c, i18n.MsgOK), Data: conv})
}

// Delete removes a conversion record.
func (h *ConversionHandler) Delete(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, dto.ErrorResponse{Success: false, Code: http.StatusBadRequest, Message: i18n.T(c, i18n.MsgInvalidID)})
		return
	}

	if err := h.svc.DeleteConversion(id); err != nil {
		logger.Error("Failed to delete conversion", zap.Error(err))
		writeInternalError(c)
		return
	}

	c.JSON(http.StatusOK, dto.SuccessResponse{Success: true, Code: http.StatusOK, Message: i18n.T(c, i18n.MsgDeleted)})
}

// Get retrieves a single conversion record.
func (h *ConversionHandler) Get(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, dto.ErrorResponse{Success: false, Code: http.StatusBadRequest, Message: i18n.T(c, i18n.MsgInvalidID)})
		return
	}

	conv, err := h.svc.FindByIDOrFail(id)
	if err != nil {
		writeConversionNotFound(c, id)
		return
	}

	c.JSON(http.StatusOK, dto.SuccessResponse{Success: true, Code: http.StatusOK, Message: i18n.T(c, i18n.MsgOK), Data: conv})
}

// Start begins a conversion.
func (h *ConversionHandler) Start(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, dto.ErrorResponse{Success: false, Code: http.StatusBadRequest, Message: i18n.T(c, i18n.MsgInvalidID)})
		return
	}

	if err := h.svc.StartConversion(id); err != nil {
		logger.Error("Failed to start conversion", zap.Int64("id", id), zap.Error(err))
		writeInternalError(c)
		return
	}

	c.JSON(http.StatusOK, dto.SuccessResponse{Success: true, Code: http.StatusOK, Message: i18n.T(c, i18n.MsgOK)})
}

// Stop cancels a running conversion.
func (h *ConversionHandler) Stop(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, dto.ErrorResponse{Success: false, Code: http.StatusBadRequest, Message: i18n.T(c, i18n.MsgInvalidID)})
		return
	}

	if err := h.svc.StopConversion(id); err != nil {
		logger.Error("Failed to stop conversion", zap.Int64("id", id), zap.Error(err))
		writeInternalError(c)
		return
	}

	c.JSON(http.StatusOK, dto.SuccessResponse{Success: true, Code: http.StatusOK, Message: i18n.T(c, i18n.MsgOK)})
}
