//go:build windows

package runner

import (
	"os"
	"os/exec"
)

func configureExecProcessGroup(_ *exec.Cmd) {}

func interruptExecProcess(cmd *exec.Cmd) error {
	if cmd.Process == nil {
		return nil
	}
	return cmd.Process.Signal(os.Interrupt)
}

func killExecProcess(cmd *exec.Cmd) error {
	if cmd.Process == nil {
		return nil
	}
	return cmd.Process.Kill()
}
