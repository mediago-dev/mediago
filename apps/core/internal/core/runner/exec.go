// Package runner contains the command execution and output reading implementation
package runner

import (
	"bufio"
	"bytes"
	"context"
	"io"
	"os/exec"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	mediagocore "caorushizi.cn/mediago/internal/core"
	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/transform"
)

// ExecRunner is a command executor based on exec.CommandContext
type ExecRunner struct{}

// NewExecRunner creates a new command executor instance
func NewExecRunner() *ExecRunner {
	return &ExecRunner{}
}

// Run executes a command and reads stdout/stderr line by line
// ctx: context for cancellation support
// binPath: path to the executable
// args: command-line arguments
// onStdLine: per-line callback (all output is normalized to UTF-8)
func (r *ExecRunner) Run(ctx context.Context, binPath string, args []string, onStdLine func(string)) error {
	return r.RunWithOptions(ctx, binPath, args, onStdLine, mediagocore.RunnerOptions{})
}

// RunWithOptions executes a command and supports a bounded cooperative stop
// before falling back to a forced kill.
func (r *ExecRunner) RunWithOptions(ctx context.Context, binPath string, args []string, onStdLine func(string), options mediagocore.RunnerOptions) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	cmd := exec.Command(binPath, args...)
	configureExecProcessGroup(cmd)
	if options.Environment != nil {
		cmd.Env = options.Environment
	}
	if options.OutputLines && runtime.GOOS != "windows" {
		// The HLS downloader renders progress even on a pipe. Give its
		// renderer a usable terminal size on headless Unix hosts.
		env := cmd.Environ()
		hasTerminal := slices.ContainsFunc(env, func(entry string) bool {
			term, ok := strings.CutPrefix(entry, "TERM=")
			return ok && term != "" && term != "dumb"
		})
		if !hasTerminal {
			cmd.Env = append(env, "TERM=xterm-256color", "COLUMNS=80", "LINES=24")
		}
	}

	// Cmd.Wait drains both streams before the writers below are closed. A
	// concurrent Wait on StdoutPipe/StderrPipe can discard their final lines.
	stdout, stdoutWriter := io.Pipe()
	stderr, stderrWriter := io.Pipe()
	defer stdout.Close()
	defer stderr.Close()
	defer stdoutWriter.Close()
	defer stderrWriter.Close()
	cmd.Stdout, cmd.Stderr = stdoutWriter, stderrWriter
	cmd.WaitDelay = time.Second

	// start the process
	if err := cmd.Start(); err != nil {
		return err
	}

	// read pipe lines and normalize to UTF-8
	var outputMu sync.Mutex
	readPipe := func(scanner *bufio.Scanner) {
		scanner.Buffer(make([]byte, 64*1024), 1024*1024)
		scanner.Split(splitTerminalLine)
		for scanner.Scan() {
			b := scanner.Bytes()
			if len(b) == 0 {
				continue
			}
			line := decodeToUTF8(b)
			if onStdLine != nil {
				outputMu.Lock()
				onStdLine(line)
				outputMu.Unlock()
			}
		}
	}

	// concurrently read stdout and stderr
	stdoutScanner := bufio.NewScanner(stdout)
	stderrScanner := bufio.NewScanner(stderr)

	done := make(chan struct{}, 2)

	go func() {
		readPipe(stdoutScanner)
		stdout.Close()
		done <- struct{}{}
	}()

	go func() {
		readPipe(stderrScanner)
		stderr.Close()
		done <- struct{}{}
	}()

	cmdDone := make(chan error, 1)
	go func() {
		err := cmd.Wait()
		stdoutWriter.Close()
		stderrWriter.Close()
		cmdDone <- err
	}()

	waitForReaders := func() {
		<-done
		<-done
	}

	select {
	case err := <-cmdDone:
		waitForReaders()
		return err
	case <-ctx.Done():
		if gracefulStopRequested(options) {
			if err := interruptExecProcess(cmd); err == nil {
				timer := time.NewTimer(gracefulStopPeriod(options))
				select {
				case <-cmdDone:
					timer.Stop()
				case <-timer.C:
					_ = killExecProcess(cmd)
					<-cmdDone
				}
			} else {
				_ = killExecProcess(cmd)
				<-cmdDone
			}
		} else {
			_ = killExecProcess(cmd)
			<-cmdDone
		}
		waitForReaders()
		return ctx.Err()
	}
}

// decodeToUTF8 attempts to decode a byte slice of unknown encoding to a UTF-8 string
func decodeToUTF8(b []byte) string {
	if len(b) == 0 {
		return ""
	}
	if utf8.Valid(b) {
		return string(b)
	}
	// try GB18030 first, then GBK
	if s, ok := tryDecode(simplifiedchinese.GB18030.NewDecoder(), b); ok {
		return s
	}
	if s, ok := tryDecode(simplifiedchinese.GBK.NewDecoder(), b); ok {
		return s
	}
	// fallback: convert as-is
	return string(b)
}

func tryDecode(dec *encoding.Decoder, b []byte) (string, bool) {
	r := transform.NewReader(bytes.NewReader(b), dec)
	out, err := io.ReadAll(r)
	if err != nil {
		return "", false
	}
	if utf8.Valid(out) {
		return string(out), true
	}
	return string(out), true
}
