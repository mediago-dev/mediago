package server

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/url"
	"strings"
	"time"

	"caorushizi.cn/mediago/assets"
	"caorushizi.cn/mediago/internal/api/handler"
	"caorushizi.cn/mediago/internal/api/middleware"
	"caorushizi.cn/mediago/internal/api/sse"
	"caorushizi.cn/mediago/internal/core"
	"caorushizi.cn/mediago/internal/db"
	"caorushizi.cn/mediago/internal/db/repo"
	"caorushizi.cn/mediago/internal/discovery"
	dockerproxy "caorushizi.cn/mediago/internal/docker"
	"caorushizi.cn/mediago/internal/i18n"
	"caorushizi.cn/mediago/internal/modules"
	"caorushizi.cn/mediago/internal/service"
	"caorushizi.cn/mediago/internal/tasklog"
	"caorushizi.cn/mediago/internal/video"
	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
)

// Server wraps the Gin Engine with its business dependencies.
type Server struct {
	queue  *core.TaskQueue
	hub    *sse.Hub
	engine *gin.Engine
	logs   *tasklog.Manager

	taskHandler            *handler.TaskHandler
	configHandler          *handler.ConfigHandler
	eventHandler           *handler.EventHandler
	healthHandler          *handler.HealthHandler
	authHandler            *handler.AuthHandler
	utilHandler            *handler.UtilHandler
	sourceHandler          *handler.SourceHandler
	discoveryBridgeHandler *handler.DiscoveryBridgeHandler
	discoveryHandler       *handler.DiscoveryHandler
	dockerHandler          *handler.DockerHandler
	moduleHandler          *handler.ModuleHandler
	webModuleUpdates       bool
	discoveryService       *discovery.Service
	discoveryBroker        *discovery.Broker

	// Database persistence handlers (available when database is non-nil)
	downloadHandler   *handler.DownloadHandler
	favoriteHandler   *handler.FavoriteHandler
	conversionHandler *handler.ConversionHandler

	// Download & conversion services
	downloadService   *service.DownloadTaskService
	conversionService *service.ConversionService

	// Video player handler (available when video-root is configured)
	videoHandler *video.Handler
}

// Options holds optional configuration for the server.
type Options struct {
	AuthSetupToken      string
	OnAuthSetupComplete func()
	EnableAuth          bool
	FFmpegBin           string
	Modules             *modules.Manager
	VideoRoot           string
	GetLocalDir         func() string
	EnvPaths            handler.EnvPaths
	ElectronBridgeToken string
}

func isAllowedCORSOrigin(origin string) bool {
	if origin == "" {
		return false
	}
	parsed, err := url.Parse(origin)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(parsed.Scheme)
	switch scheme {
	case "chrome-extension", "moz-extension", "safari-web-extension":
		return true
	case "http", "https":
		host := strings.ToLower(parsed.Hostname())
		return host == "localhost" || host == "127.0.0.1" || host == "::1"
	default:
		// Electron custom app scheme (e.g. mediago-community://index.html)
		return strings.HasPrefix(scheme, "mediago")
	}
}

func redactedLogPath(rawPath string) string {
	parsed, err := url.ParseRequestURI(rawPath)
	if err != nil {
		return rawPath
	}
	q := parsed.Query()
	if q.Has("token") {
		q.Set("token", "[REDACTED]")
		parsed.RawQuery = q.Encode()
		return parsed.RequestURI()
	}
	return rawPath
}

// New creates an HTTP server instance.
func New(queue *core.TaskQueue, logs *tasklog.Manager, database *db.Database, confStore handler.ConfigStore, opts ...Options) *Server {
	var opt Options
	if len(opts) > 0 {
		opt = opts[0]
	}

	engine := gin.New()
	engine.Use(gin.LoggerWithFormatter(func(param gin.LogFormatterParams) string {
		return fmt.Sprintf("[GIN] %v | %3d | %13v | %15s | %-7s %#v\n%s",
			param.TimeStamp.Format("2006/01/02 - 15:04:05"),
			param.StatusCode,
			param.Latency,
			param.ClientIP,
			param.Method,
			redactedLogPath(param.Path),
			param.ErrorMessage,
		)
	}), gin.Recovery())
	corsMiddleware := cors.New(cors.Config{
		AllowOriginFunc: func(origin string) bool {
			return isAllowedCORSOrigin(origin)
		},
		AllowMethods:     []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Origin", "Content-Type", "Accept", "Authorization", "X-API-Key"},
		ExposeHeaders:    []string{"Content-Length"},
		AllowCredentials: false,
	})
	engine.Use(func(c *gin.Context) {
		if strings.HasPrefix(c.Request.URL.Path, "/api/bridge/") {
			c.Next()
			return
		}
		corsMiddleware(c)
	})

	// i18n middleware — resolve language before auth so error messages are translated
	engine.Use(i18n.Middleware(func() string {
		lang, _ := confStore.Get("language").(string)
		return lang
	}))

	// Optional auth middleware
	if opt.EnableAuth {
		engine.Use(middleware.AuthMiddleware(confStore))
	}

	hub := sse.New()
	sourceInspector := service.NewM3U8Inspector(confStore)
	discoveryBroker := discovery.NewBroker()
	discoveryService := discovery.NewService(discovery.NewStore(discovery.StoreOptions{}), sourceInspector, discoveryBroker)
	discoveryBroker.SetLifecycleHooks(
		func() { _ = discoveryService.DispatchPending(context.Background()) },
		func(id string) { discoveryService.HandleExecutorDisconnect(id) },
	)

	srv := &Server{
		queue:                  queue,
		hub:                    hub,
		engine:                 engine,
		logs:                   logs,
		taskHandler:            handler.NewTaskHandler(queue),
		configHandler:          handler.NewConfigHandler(confStore, hub, opt.EnableAuth),
		eventHandler:           handler.NewEventHandler(hub),
		healthHandler:          handler.NewHealthHandler(),
		authHandler:            handler.NewAuthHandler(confStore, handler.AuthOptions{RequireSetupToken: opt.EnableAuth, SetupToken: opt.AuthSetupToken, OnSetupComplete: opt.OnAuthSetupComplete}),
		utilHandler:            handler.NewUtilHandler(opt.EnvPaths),
		sourceHandler:          handler.NewSourceHandler(sourceInspector),
		discoveryBridgeHandler: handler.NewDiscoveryBridgeHandler(opt.ElectronBridgeToken, discoveryBroker, discoveryService),
		dockerHandler:          handler.NewDockerHandler(dockerproxy.NewClient(confStore), discoveryService),
		discoveryService:       discoveryService,
		discoveryBroker:        discoveryBroker,
	}

	ffmpegPath := func() string { return opt.FFmpegBin }
	if opt.Modules != nil {
		srv.moduleHandler = handler.NewModuleHandler(opt.Modules)
		srv.webModuleUpdates = opt.EnableAuth && opt.ElectronBridgeToken == ""
		ffmpegPath = func() string { return opt.Modules.Path(core.FFmpegBinaryName) }
	}

	// Initialize persistence-related components when a database is provided
	if database != nil {
		videoRepo := repo.NewVideoRepository(database)
		favoriteRepo := repo.NewFavoriteRepository(database)
		conversionRepo := repo.NewConversionRepository(database)

		isDesktop := strings.TrimSpace(opt.ElectronBridgeToken) != ""
		getLocalDir := opt.GetLocalDir
		if getLocalDir == nil {
			getLocalDir = func() string { return opt.VideoRoot }
		}
		var conversionRoot func() string
		if !isDesktop {
			conversionRoot = getLocalDir
		}

		downloadSvc := service.NewDownloadTaskService(videoRepo, queue, logs)
		favoriteSvc := service.NewFavoriteService(favoriteRepo)
		converter := service.NewConverter(ffmpegPath)
		conversionSvc := service.NewConversionService(conversionRepo, converter, hub, conversionRoot)

		srv.downloadHandler = handler.NewDownloadHandler(downloadSvc, confStore, hub)
		srv.favoriteHandler = handler.NewFavoriteHandler(favoriteSvc)
		srv.conversionHandler = handler.NewConversionHandler(conversionSvc)
		srv.downloadService = downloadSvc
		srv.conversionService = conversionSvc

		// Video player service (requires video root directory)
		if opt.VideoRoot != "" || opt.GetLocalDir != nil {
			videoSvc := video.NewService(videoRepo, getLocalDir, isDesktop, logs)
			srv.videoHandler = video.NewHandler(videoSvc)
		}
	}

	srv.discoveryHandler = handler.NewDiscoveryHandler(discoveryService, srv.downloadService, confStore, hub)

	srv.registerRoutes()
	srv.setupQueueCallbacks()

	// Serve embedded player UI at /player/
	srv.engine.Use(newEmbeddedSPAHandler(embeddedSPAConfig{
		FS:         assets.PlayerFS,
		Root:       "player",
		PathPrefix: "/player",
	}))

	// Electron owns its renderer. Other runtimes serve the embedded main UI.
	if shouldServeMainUI(opt.ElectronBridgeToken) {
		srv.serveEmbeddedMainUI(assets.WebFS)
	}

	return srv
}

func shouldServeMainUI(electronBridgeToken string) bool {
	return strings.TrimSpace(electronBridgeToken) == ""
}

func (s *Server) serveEmbeddedMainUI(files fs.FS) {
	s.engine.POST("/share", handleWebShareTarget)
	s.engine.NoRoute(newEmbeddedSPAHandler(embeddedSPAConfig{
		FS:         files,
		Root:       "web",
		PathPrefix: "/",
	}))
}

// Run starts the HTTP server on the given address.
func (s *Server) Run(addr string) error {
	return s.RunWithContext(context.Background(), addr)
}

// RunWithContext starts the HTTP server with safe timeouts and shuts down
// gracefully when ctx is cancelled.
func (s *Server) RunWithContext(ctx context.Context, addr string) error {
	httpSrv := &http.Server{
		Addr:              addr,
		Handler:           s.engine,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		err := httpSrv.ListenAndServe()
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
			return
		}
		errCh <- nil
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shutdownCtx)
		return <-errCh
	}
}

// Engine returns the underlying Gin Engine (primarily used for testing).
func (s *Server) Engine() *gin.Engine {
	return s.engine
}

func (s *Server) Close() {
	if s.conversionService != nil {
		s.conversionService.Close()
	}
	if s.discoveryService != nil {
		s.discoveryService.Close()
	}
}
