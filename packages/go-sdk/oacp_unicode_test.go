// SPDX-License-Identifier: Apache-2.0
package grantex

import (
	"fmt"
	"math"
	"strings"
	"testing"
)

func TestOacpHex4CodeUnitRange(t *testing.T) {
	for value := 0; value <= math.MaxUint16; value++ {
		lower := fmt.Sprintf("%04x", value)
		for _, digits := range []string{lower, strings.ToUpper(lower)} {
			parser := oacpParser{data: []byte("x" + digits + "tail"), pos: 1}
			got, ok := parser.hex4()
			if !ok || got != rune(value) || parser.pos != 5 || string(parser.data[parser.pos:]) != "tail" {
				t.Fatalf("code unit %q: got %U, valid=%v, position=%d", digits, got, ok, parser.pos)
			}
		}
	}
	for _, input := range []string{"", "0", "000", "zzzz", "0x01", "-001", "+001", "00g0"} {
		parser := oacpParser{data: []byte(input)}
		if got, ok := parser.hex4(); ok || got != 0 || parser.pos != 0 {
			t.Fatalf("invalid escape %q must fail without consuming input", input)
		}
	}
}
