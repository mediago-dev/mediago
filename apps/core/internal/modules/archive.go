package modules

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/ulikunitz/xz"
)

// Only the named executables are written, always under their own known names.
type extraction struct {
	destination string
	wanted      map[string]string // archive basename -> tool name
	sums        map[string]string
}

func (x *extraction) member(name string) (string, error) {
	name = strings.TrimPrefix(name, "./")
	tool, ok := x.wanted[path.Base(name)]
	if !ok {
		return "", nil
	}
	if !fs.ValidPath(name) || strings.ContainsRune(name, '\\') {
		return "", errors.New("invalid path for executable in release archive")
	}
	if _, duplicate := x.sums[tool]; duplicate {
		return "", fmt.Errorf("duplicate %s in release archive", tool)
	}
	return tool, nil
}

func (x *extraction) write(name string, src io.Reader) error {
	file, err := os.OpenFile(filepath.Join(x.destination, filename(name)), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	hash := sha256.New()
	n, err := io.Copy(io.MultiWriter(file, hash), io.LimitReader(src, maxBinarySize+1))
	if err = errors.Join(err, file.Close()); err != nil {
		return err
	}
	if n == 0 || n > maxBinarySize {
		return fmt.Errorf("invalid executable size for %s", name)
	}
	x.sums[name] = hex.EncodeToString(hash.Sum(nil))
	return nil
}

func (x *extraction) unzip(archive *os.File, size int64) error {
	reader, err := zip.NewReader(archive, size)
	if err != nil {
		return err
	}
	for _, entry := range reader.File {
		if entry.FileInfo().IsDir() {
			continue
		}
		tool, err := x.member(entry.Name)
		if err != nil {
			return err
		}
		if tool == "" {
			continue
		}
		if !entry.Mode().IsRegular() || entry.UncompressedSize64 > maxBinarySize {
			return fmt.Errorf("invalid ZIP entry for %s", tool)
		}
		src, err := entry.Open()
		if err != nil {
			return err
		}
		if err := errors.Join(x.write(tool, src), src.Close()); err != nil {
			return err
		}
	}
	return nil
}

func (x *extraction) untar(src io.Reader) error {
	// Bound skipped files as well as the requested executable(s).
	limit := &io.LimitedReader{R: src, N: 2*maxBinarySize + (8 << 20)}
	reader := tar.NewReader(limit)
	for {
		entry, err := reader.Next()
		if errors.Is(err, io.EOF) && limit.N > 0 {
			return nil
		}
		if err != nil {
			return fmt.Errorf("read release tar archive: %w", err)
		}
		if entry.Typeflag == tar.TypeDir {
			continue
		}
		tool, err := x.member(entry.Name)
		if err != nil {
			return err
		}
		if tool == "" {
			continue
		}
		if entry.Typeflag != tar.TypeReg || entry.Size > maxBinarySize {
			return fmt.Errorf("invalid TAR entry for %s", tool)
		}
		if err := x.write(tool, reader); err != nil {
			return err
		}
	}
}

func unpack(pkg *upstreamPackage, archivePath, destination string, tools []string) (map[string]string, error) {
	archive, err := os.Open(archivePath)
	if err != nil {
		return nil, err
	}
	defer archive.Close()
	x := extraction{destination: destination, wanted: make(map[string]string), sums: make(map[string]string)}
	for _, name := range tools {
		x.wanted[filename(name)] = name
	}
	switch {
	case strings.HasSuffix(pkg.asset, ".zip"):
		err = x.unzip(archive, pkg.size)
	case strings.HasSuffix(pkg.asset, ".tar.xz"):
		var src *xz.Reader
		if src, err = xz.NewReader(archive); err == nil {
			err = x.untar(src)
		}
	case strings.HasSuffix(pkg.asset, ".gz"):
		var src *gzip.Reader
		if src, err = gzip.NewReader(archive); err == nil {
			if strings.HasSuffix(pkg.asset, ".tar.gz") {
				err = x.untar(src)
			} else {
				err = x.write(tools[0], src)
			}
			err = errors.Join(err, src.Close())
		}
	default:
		err = x.write(tools[0], archive)
	}
	if err != nil {
		return nil, err
	}
	for _, name := range tools {
		sum, ok := x.sums[name]
		if !ok {
			return nil, fmt.Errorf("upstream package is missing %s", name)
		}
		if pkg.pinnedBinarySHA != "" && len(tools) == 1 && sum != pkg.pinnedBinarySHA {
			return nil, fmt.Errorf("%s differs from the checksum bundled for this upstream release", name)
		}
		if err := os.Chmod(filepath.Join(destination, filename(name)), 0o755); err != nil {
			return nil, err
		}
	}
	return x.sums, nil
}
