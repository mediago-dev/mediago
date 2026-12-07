package service

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"caorushizi.cn/mediago/internal/logger"
)

var (
	ErrInvalidConversionFormat  = errors.New("unsupported output format")
	ErrInvalidConversionQuality = errors.New("unsupported conversion quality")
	ErrInvalidConversionInput   = errors.New("invalid conversion input path")
)

var allowedConversionFormats = map[string]struct{}{
	"mp4": {}, "mkv": {}, "webm": {}, "mov": {},
	"mp3": {}, "aac": {}, "flac": {}, "wav": {}, "m4a": {},
}

var allowedConversionQualities = map[string]struct{}{
	"": {}, "high": {}, "medium": {}, "low": {},
}

func validateConversionOptions(outputFormat, quality string) (string, string, error) {
	format := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(outputFormat), "."))
	if _, ok := allowedConversionFormats[format]; !ok {
		return "", "", fmt.Errorf("%w: %q", ErrInvalidConversionFormat, outputFormat)
	}
	q := strings.ToLower(strings.TrimSpace(quality))
	if _, ok := allowedConversionQualities[q]; !ok {
		return "", "", fmt.Errorf("%w: %q", ErrInvalidConversionQuality, quality)
	}
	if q == "" {
		q = "medium"
	}
	return format, q, nil
}

func sanitizeConversionInputPath(inputPath string) (string, error) {
	cleaned := strings.TrimSpace(inputPath)
	if cleaned == "" || strings.HasPrefix(cleaned, "-") || strings.ContainsAny(cleaned, "\r\n\x00") {
		return "", ErrInvalidConversionInput
	}
	// Reject FFmpeg protocol schemes (http://, concat:, subfile:, crypto:, etc.)
	lower := strings.ToLower(cleaned)
	if strings.Contains(lower, "://") {
		return "", ErrInvalidConversionInput
	}
	if colon := strings.IndexByte(cleaned, ':'); colon > 1 {
		return "", ErrInvalidConversionInput
	}
	return cleaned, nil
}

// resolveConfinedConversionInput confines candidate inside confinedRoot using
// os.OpenRoot before inspecting the filesystem, preventing traversal and
// symlink escapes outside the configured download directory.
func resolveConfinedConversionInput(cleaned, confinedRoot string) (string, error) {
	absRoot, err := filepath.Abs(confinedRoot)
	if err != nil {
		return "", ErrInvalidConversionInput
	}
	cleanAbsRoot := filepath.Clean(absRoot)
	resolvedRoot, err := filepath.EvalSymlinks(cleanAbsRoot)
	if err != nil {
		resolvedRoot = cleanAbsRoot
	}

	var rel string
	if filepath.IsAbs(cleaned) {
		cleanInput := filepath.Clean(cleaned)
		if r, relErr := filepath.Rel(resolvedRoot, cleanInput); relErr == nil && filepath.IsLocal(r) {
			rel = r
		} else if r, relErr := filepath.Rel(cleanAbsRoot, cleanInput); relErr == nil && filepath.IsLocal(r) {
			rel = r
		} else {
			return "", ErrInvalidConversionInput
		}
	} else {
		rel = filepath.Clean(cleaned)
		if !filepath.IsLocal(rel) {
			return "", ErrInvalidConversionInput
		}
	}

	root, err := os.OpenRoot(resolvedRoot)
	if err != nil {
		return "", ErrInvalidConversionInput
	}
	defer root.Close()

	info, err := root.Stat(rel)
	if err != nil || !info.Mode().IsRegular() {
		return "", ErrInvalidConversionInput
	}
	return filepath.Join(resolvedRoot, rel), nil
}

// ValidateConversionInput validates HTTP creation inputs without touching
// unconfined desktop paths before execution. In server/Docker mode
// (confinedRoot != ""), the input is strictly confined and verified via os.Root.
func ValidateConversionInput(inputPath, outputFormat, quality, confinedRoot string) (string, string, string, error) {
	format, q, err := validateConversionOptions(outputFormat, quality)
	if err != nil {
		return "", "", "", err
	}
	cleaned, err := sanitizeConversionInputPath(inputPath)
	if err != nil {
		return "", "", "", err
	}

	if strings.TrimSpace(confinedRoot) != "" {
		resolved, err := resolveConfinedConversionInput(cleaned, confinedRoot)
		if err != nil {
			return "", "", "", err
		}
		return resolved, format, q, nil
	}

	if !filepath.IsAbs(cleaned) {
		return "", "", "", ErrInvalidConversionInput
	}
	return filepath.Clean(cleaned), format, q, nil
}

// ValidateConversionRequest validates outputFormat, quality, and inputPath
// before invoking ffmpeg. When confinedRoot is non-empty (server/Docker mode),
// inputPath must resolve inside confinedRoot.
func ValidateConversionRequest(inputPath, outputFormat, quality, confinedRoot string) (string, string, string, error) {
	format, q, err := validateConversionOptions(outputFormat, quality)
	if err != nil {
		return "", "", "", err
	}
	cleaned, err := sanitizeConversionInputPath(inputPath)
	if err != nil {
		return "", "", "", err
	}

	if strings.TrimSpace(confinedRoot) != "" {
		resolved, err := resolveConfinedConversionInput(cleaned, confinedRoot)
		if err != nil {
			return "", "", "", err
		}
		return resolved, format, q, nil
	}

	absInput, err := filepath.Abs(cleaned)
	if err != nil {
		return "", "", "", ErrInvalidConversionInput
	}
	resolvedInput, err := filepath.EvalSymlinks(absInput)
	if err != nil {
		return "", "", "", ErrInvalidConversionInput
	}
	info, err := os.Stat(resolvedInput)
	if err != nil || !info.Mode().IsRegular() {
		return "", "", "", ErrInvalidConversionInput
	}

	return resolvedInput, format, q, nil
}

const maxFFmpegErrorLines = 24

var (
	ffmpegTimeRegex     = regexp.MustCompile(`time=(\d+):(\d+):(\d+)\.(\d+)`)
	ffmpegDurationRegex = regexp.MustCompile(`Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)`)
)

// ProgressCallback is called with the conversion progress (0-100).
type ProgressCallback func(progress int)

// Converter manages ffmpeg conversion processes.
type Converter struct {
	ffmpegPath func() string
	mu         sync.Mutex
	cancels    map[int64]context.CancelFunc
}

// NewConverter resolves the selected FFmpeg when each conversion starts.
func NewConverter(ffmpegPath func() string) *Converter {
	return &Converter{
		ffmpegPath: ffmpegPath,
		cancels:    make(map[int64]context.CancelFunc),
	}
}

// Start begins an ffmpeg conversion. It blocks until the conversion completes or is cancelled.
// The onProgress callback is called periodically with the current progress percentage.
func (c *Converter) Start(id int64, inputPath, outputFormat, quality, confinedRoot string, onProgress ProgressCallback) (outputPath string, err error) {
	ffmpegBin := c.ffmpegPath()
	if ffmpegBin == "" {
		return "", fmt.Errorf("ffmpeg binary path not configured")
	}

	validatedInput, validatedFormat, validatedQuality, err := ValidateConversionRequest(inputPath, outputFormat, quality, confinedRoot)
	if err != nil {
		return "", err
	}

	// Generate output path: same dir, new extension; avoid clobbering input in-place.
	dir := filepath.Dir(validatedInput)
	ext := filepath.Ext(validatedInput)
	base := strings.TrimSuffix(filepath.Base(validatedInput), ext)
	outputPath = filepath.Join(dir, base+"."+validatedFormat)
	if filepath.Clean(outputPath) == filepath.Clean(validatedInput) {
		outputPath = filepath.Join(dir, base+"_converted."+validatedFormat)
	}

	ctx, cancel := context.WithCancel(context.Background())
	c.mu.Lock()
	c.cancels[id] = cancel
	c.mu.Unlock()

	defer func() {
		c.mu.Lock()
		delete(c.cancels, id)
		c.mu.Unlock()
		cancel()
	}()

	// Get input duration for progress calculation under a bounded cancellable context
	probeCtx, probeCancel := context.WithTimeout(ctx, 15*time.Second)
	duration := probeDuration(probeCtx, ffmpegBin, validatedInput)
	probeCancel()
	if ctx.Err() != nil {
		return "", fmt.Errorf("conversion cancelled")
	}

	// Build ffmpeg args
	args := buildFFmpegArgs(validatedInput, outputPath, validatedFormat, validatedQuality)

	cmd := exec.CommandContext(ctx, ffmpegBin, args...)

	// ffmpeg writes progress to stderr
	stderr, pipeErr := cmd.StderrPipe()
	if pipeErr != nil {
		return "", fmt.Errorf("failed to get stderr pipe: %w", pipeErr)
	}

	if err := cmd.Start(); err != nil {
		return "", fmt.Errorf("failed to start ffmpeg: %w", err)
	}

	// Always consume stderr. Leaving it unread can block ffmpeg once the pipe buffer fills.
	scanner := bufio.NewScanner(stderr)
	scanner.Split(scanFFmpegOutput)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	errorLines := make([]string, 0, maxFFmpegErrorLines)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}

		errorLines = appendRecentLine(errorLines, line)
		if duration > 0 && onProgress != nil {
			if matches := ffmpegTimeRegex.FindStringSubmatch(line); matches != nil {
				h, _ := strconv.Atoi(matches[1])
				m, _ := strconv.Atoi(matches[2])
				s, _ := strconv.Atoi(matches[3])
				elapsed := time.Duration(h)*time.Hour + time.Duration(m)*time.Minute + time.Duration(s)*time.Second
				pct := int(float64(elapsed) / float64(duration) * 100)
				if pct > 100 {
					pct = 100
				}
				onProgress(pct)
			}
		}
	}
	scanErr := scanner.Err()

	if waitErr := cmd.Wait(); waitErr != nil {
		if ctx.Err() == context.Canceled {
			return "", fmt.Errorf("conversion cancelled")
		}
		return "", formatFFmpegFailure(outputFormat, waitErr, errorLines)
	}
	if scanErr != nil {
		return "", fmt.Errorf("failed to read ffmpeg output: %w", scanErr)
	}

	return outputPath, nil
}

// Stop cancels a running conversion.
func (c *Converter) Stop(id int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if cancel, ok := c.cancels[id]; ok {
		cancel()
	}
}

// StopAll cancels every active conversion (used on server shutdown).
func (c *Converter) StopAll() {
	c.mu.Lock()
	cancels := make([]context.CancelFunc, 0, len(c.cancels))
	for _, cancel := range c.cancels {
		cancels = append(cancels, cancel)
	}
	c.mu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
}

// probeDuration uses ffprobe to get the input file duration.
func probeDuration(ctx context.Context, ffmpegBin, inputPath string) time.Duration {
	ffprobe := companionBinaryPath(ffmpegBin, "ffprobe")
	if _, err := os.Stat(ffprobe); err == nil {
		cmd := exec.CommandContext(ctx, ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", inputPath)
		out, cmdErr := cmd.Output()
		if cmdErr == nil {
			if duration := parseSecondsDuration(strings.TrimSpace(string(out))); duration > 0 {
				return duration
			}
		} else {
			logger.Warnf("ffprobe failed for %s: %v", inputPath, cmdErr)
		}
	}

	// Some dependency bundles contain ffmpeg without ffprobe. Reading the input
	// metadata through ffmpeg is fast and still provides the duration.
	cmd := exec.CommandContext(ctx, ffmpegBin, "-hide_banner", "-i", inputPath)
	out, _ := cmd.CombinedOutput()
	if duration := parseFFmpegDuration(string(out)); duration > 0 {
		return duration
	}

	logger.Warnf("unable to determine media duration for %s", inputPath)
	return 0
}

func companionBinaryPath(binaryPath, binaryName string) string {
	return filepath.Join(filepath.Dir(binaryPath), binaryName+filepath.Ext(binaryPath))
}

func parseSecondsDuration(value string) time.Duration {
	seconds, err := strconv.ParseFloat(value, 64)
	if err != nil {
		return 0
	}
	return time.Duration(seconds * float64(time.Second))
}

func parseFFmpegDuration(output string) time.Duration {
	matches := ffmpegDurationRegex.FindStringSubmatch(output)
	if matches == nil {
		return 0
	}

	hours, _ := strconv.Atoi(matches[1])
	minutes, _ := strconv.Atoi(matches[2])
	seconds, err := strconv.ParseFloat(matches[3], 64)
	if err != nil {
		return 0
	}

	return time.Duration(hours)*time.Hour + time.Duration(minutes)*time.Minute + time.Duration(seconds*float64(time.Second))
}

func appendRecentLine(lines []string, line string) []string {
	if len(lines) == maxFFmpegErrorLines {
		copy(lines, lines[1:])
		lines[len(lines)-1] = line
		return lines
	}
	return append(lines, line)
}

func formatFFmpegFailure(outputFormat string, runErr error, lines []string) error {
	detail := summarizeFFmpegError(lines)
	if isAudioOutputFormat(outputFormat) && strings.Contains(strings.ToLower(detail), "output file does not contain any stream") {
		return fmt.Errorf("source file has no audio stream")
	}
	if detail != "" {
		return fmt.Errorf("ffmpeg failed: %s", detail)
	}
	return fmt.Errorf("ffmpeg failed: %w", runErr)
}

func summarizeFFmpegError(lines []string) string {
	priorities := []string{
		"output file does not contain any stream",
		"matches no streams",
		"invalid data found",
		"permission denied",
		"no such file or directory",
		"unknown encoder",
		"error",
	}
	for _, priority := range priorities {
		for i := len(lines) - 1; i >= 0; i-- {
			if strings.Contains(strings.ToLower(lines[i]), priority) {
				return lines[i]
			}
		}
	}
	if len(lines) > 0 {
		return lines[len(lines)-1]
	}
	return ""
}

func isAudioOutputFormat(format string) bool {
	switch strings.ToLower(format) {
	case "mp3", "aac", "flac", "wav":
		return true
	default:
		return false
	}
}

// scanFFmpegOutput is a split function for bufio.Scanner that splits on \r or \n.
// ffmpeg uses \r for progress line overwrites.
func scanFFmpegOutput(data []byte, atEOF bool) (advance int, token []byte, err error) {
	if atEOF && len(data) == 0 {
		return 0, nil, nil
	}
	for i := 0; i < len(data); i++ {
		if data[i] == '\r' || data[i] == '\n' {
			return i + 1, data[:i], nil
		}
	}
	if atEOF {
		return len(data), data, nil
	}
	return 0, nil, nil
}

// buildFFmpegArgs builds the ffmpeg command-line arguments for a given format and quality.
func buildFFmpegArgs(input, output, format, quality string) []string {
	args := []string{"-y", "-i", input}

	switch format {
	case "mp4", "mkv":
		crf := qualityCRF(quality)
		args = append(args, "-c:v", "libx264", "-crf", strconv.Itoa(crf), "-c:a", "aac", "-b:a", "192k")
	case "webm":
		crf := qualityCRF(quality)
		args = append(args, "-c:v", "libvpx-vp9", "-crf", strconv.Itoa(crf), "-b:v", "0", "-c:a", "libopus")
	case "mp3":
		args = append(args, "-vn", "-acodec", "libmp3lame", "-b:a", audioQualityMP3(quality))
	case "aac":
		args = append(args, "-vn", "-acodec", "aac", "-b:a", audioQualityAAC(quality))
	case "flac":
		args = append(args, "-vn", "-acodec", "flac")
	case "wav":
		args = append(args, "-vn", "-acodec", "pcm_s16le")
	default:
		// Fallback: copy streams
		args = append(args, "-c", "copy")
	}

	args = append(args, output)
	return args
}

func qualityCRF(quality string) int {
	switch quality {
	case "high":
		return 18
	case "low":
		return 28
	default:
		return 23
	}
}

func audioQualityMP3(quality string) string {
	switch quality {
	case "high":
		return "320k"
	case "low":
		return "128k"
	default:
		return "192k"
	}
}

func audioQualityAAC(quality string) string {
	switch quality {
	case "high":
		return "256k"
	case "low":
		return "96k"
	default:
		return "128k"
	}
}
