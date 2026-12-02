package core

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
)

var ErrFFmpegMerge = errors.New("FFmpeg merge failed")

const (
	m3u8FFmpegEnv = "MEDIAGO_M3U8_FFMPEG"
	m3u8StatusEnv = "MEDIAGO_M3U8_MERGE_DIR"
)

var (
	terminalCSI  = regexp.MustCompile(`\x1b\[[0-?]*[ -/]*[@-~]`)
	m3u8DoneLine = regexp.MustCompile(`\d{2}:\d{2}:\d{2}\.\d{3}\s+INFO\s*:\s*Done\s*$`)
)

func withoutM3U8Done(line string) string {
	if strings.Contains(line, "Done") {
		// The redirected console can join its final Done record to an error
		// or progress update. Keep everything preceding that record.
		plain := terminalCSI.ReplaceAllString(line, "")
		if match := m3u8DoneLine.FindStringIndex(plain); match != nil {
			return strings.TrimSpace(plain[:match[0]])
		}
	}
	return line
}

// N_m3u8DL-RE drops FFmpeg's exit code. Route its FFmpeg calls through
// mediago-core so the downloading process can read the actual merge result.
func monitorM3U8Merge(ffmpeg string, env []string) (executable, statusDir string, childEnv []string, err error) {
	executable, err = os.Executable()
	if err != nil {
		return "", "", nil, err
	}
	ffmpeg, err = filepath.Abs(ffmpeg)
	if err != nil {
		return "", "", nil, err
	}
	if _, err := os.Stat(ffmpeg); err != nil {
		return "", "", nil, &DependencyError{Tool: FFmpegBinaryName, ExpectedPath: ffmpeg, Err: err}
	}
	statusDir, err = os.MkdirTemp("", "mediago-m3u8-merge-*")
	if err != nil {
		return "", "", nil, err
	}
	return executable, statusDir, append(env, m3u8FFmpegEnv+"="+ffmpeg, m3u8StatusEnv+"="+statusDir), nil
}

// RunM3U8FFmpeg handles an invocation from the downloader before server startup.
// Probes and live pipes use the same executable and keep their native behavior.
func RunM3U8FFmpeg(args []string) (int, bool) {
	binary, dir := os.Getenv(m3u8FFmpegEnv), os.Getenv(m3u8StatusEnv)
	if binary == "" || dir == "" {
		return 0, false
	}
	os.Unsetenv(m3u8FFmpegEnv)
	os.Unsetenv(m3u8StatusEnv)
	var statusFile string
	if isFFmpegFileMerge(args) {
		// Each output has its own record. A successful retry clears only that
		// output's failure, even when several tracks merge concurrently.
		output := args[len(args)-1]
		statusFile = filepath.Join(dir, fmt.Sprintf("%x", sha256.Sum256([]byte(output))))
		if err := os.WriteFile(statusFile, []byte("process interrupted before exit status was recorded"), 0600); err != nil {
			fmt.Fprintln(os.Stderr, "record FFmpeg merge start:", err)
			return 1, true
		}
	}

	cmd := exec.Command(binary, args...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	err := cmd.Run()
	code := 0
	var detail string
	if err != nil {
		code = 1
		detail = err.Error()
		if state := cmd.ProcessState; state != nil {
			code = state.ExitCode()
			if status, ok := state.Sys().(syscall.WaitStatus); ok && status.Signaled() {
				code = 128 + int(status.Signal())
				detail = fmt.Sprintf("signal %d (%s)", status.Signal(), status.Signal())
			} else if state.Exited() {
				detail = fmt.Sprintf("exit code %d", code)
			}
		} else {
			fmt.Fprintln(os.Stderr, err)
		}
	}
	if statusFile != "" {
		var recordErr error
		if err == nil {
			recordErr = os.Remove(statusFile)
		} else {
			recordErr = os.WriteFile(statusFile, []byte(detail), 0600)
			fmt.Fprintf(os.Stderr, "%s (%s)\n", ErrFFmpegMerge, detail)
		}
		if recordErr != nil {
			fmt.Fprintln(os.Stderr, "record FFmpeg merge result:", recordErr)
			return 1, true
		}
	}
	return code, true
}

func isFFmpegFileMerge(args []string) bool {
	for i := 0; i+1 < len(args); i++ {
		if (args[i] == "-f" && args[i+1] == "concat") ||
			(args[i] == "-i" && strings.HasPrefix(args[i+1], "concat:")) {
			return true
		}
	}
	// The final multi-track mux has normal file inputs instead of concat.
	return slices.Contains(args, "-copy_unknown") && slices.Contains(args, "-map_metadata")
}

func m3u8MergeResult(dir string) error {
	files, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Errorf("read FFmpeg merge results: %w", err)
	}
	if len(files) == 0 {
		return nil
	}
	detail, err := os.ReadFile(filepath.Join(dir, files[0].Name()))
	if err != nil {
		return fmt.Errorf("read FFmpeg merge result: %w", err)
	}
	return fmt.Errorf("%w (%s)", ErrFFmpegMerge, detail)
}
