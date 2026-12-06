// SPDX-License-Identifier: Apache-2.0
package grantex

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func TestBundledOacpFixtures(t *testing.T) {
	root := filepath.Join("testdata", "shared-spec")
	raw, err := os.ReadFile(filepath.Join(root, "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var manifest struct {
		Format int               `json:"format"`
		Files  map[string]string `json:"files"`
	}
	if err := json.Unmarshal(raw, &manifest); err != nil {
		t.Fatal(err)
	}
	if manifest.Format != 1 || len(manifest.Files) != 26 {
		t.Fatal("the complete canonical fixture inventory is required")
	}
	sharedRoot := filepath.Join("..", "..", "spec", "examples")
	info, statErr := os.Stat(sharedRoot)
	if statErr != nil && !os.IsNotExist(statErr) {
		t.Fatal(statErr)
	}
	canonicalAvailable := statErr == nil && info.IsDir()
	count := 0
	err = filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			return nil
		}
		relative, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		name := filepath.ToSlash(relative)
		if name == "manifest.json" {
			return nil
		}
		expected, present := manifest.Files[name]
		if !present || !filepath.IsLocal(relative) {
			t.Fatalf("unexpected bundled fixture %q", name)
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		digest := sha256.Sum256(data)
		if hex.EncodeToString(digest[:]) != expected {
			t.Fatalf("bundled fixture %q differs from the reviewed manifest", name)
		}
		// In the monorepo, also compare the bundle with the shared protocol source.
		if canonicalAvailable {
			canonical, err := os.ReadFile(filepath.Join(sharedRoot, relative))
			if err != nil {
				return err
			}
			if sha256.Sum256(canonical) != digest {
				t.Fatalf("bundled fixture %q differs from the shared protocol source", name)
			}
		}
		count++
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if count != len(manifest.Files) {
		t.Fatal("a canonical fixture is missing from the package")
	}
	documentation, err := os.ReadFile(filepath.Join("testdata", "canonicalization.md"))
	if err != nil {
		t.Fatal(err)
	}
	documentationDigest := sha256.Sum256(documentation)
	if hex.EncodeToString(documentationDigest[:]) != "861e4c1fd61c01e1200908f7121d5aeebe1c1e66637efd923092b6d71a513a47" {
		t.Fatal("the bundled canonicalization documentation differs from its reviewed source")
	}
	if canonicalAvailable {
		canonical, err := os.ReadFile(filepath.Join("..", "..", "spec", "canonicalization.md"))
		if err != nil {
			t.Fatal(err)
		}
		if sha256.Sum256(canonical) != documentationDigest {
			t.Fatal("the bundled canonicalization documentation differs from the shared protocol source")
		}
	}
}
