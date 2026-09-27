package proto

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"sync"
)

// Go's encoding/json silently leaves absent fields at their zero value, while
// zod requires every non-optional key to be present (nullable != optional).
// checkRequired walks the target struct type and verifies that every JSON key
// without the `proto:"optional"` tag is present, recursing into nested
// structs and slices of structs.

var rawMessageType = reflect.TypeFor[json.RawMessage]()

type fieldInfo struct {
	name     string
	optional bool
	typ      reflect.Type
}

var fieldCache sync.Map // reflect.Type -> []fieldInfo

func fieldsOf(t reflect.Type) []fieldInfo {
	if v, ok := fieldCache.Load(t); ok {
		return v.([]fieldInfo)
	}
	var out []fieldInfo
	for i := range t.NumField() {
		f := t.Field(i)
		if !f.IsExported() {
			continue
		}
		tag := f.Tag.Get("json")
		if tag == "-" {
			continue
		}
		name, _, _ := strings.Cut(tag, ",")
		if name == "" {
			name = f.Name
		}
		out = append(out, fieldInfo{name: name, optional: f.Tag.Get("proto") == "optional", typ: f.Type})
	}
	fieldCache.Store(t, out)
	return out
}

func checkRequired(data json.RawMessage, target any) error {
	return checkValue(data, reflect.TypeOf(target), "")
}

func checkValue(data json.RawMessage, t reflect.Type, path string) error {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	if string(data) == "null" || t == rawMessageType {
		return nil
	}
	switch t.Kind() {
	case reflect.Struct:
		var obj map[string]json.RawMessage
		if err := json.Unmarshal(data, &obj); err != nil {
			return fmt.Errorf("%s: expected object", orRoot(path))
		}
		for _, f := range fieldsOf(t) {
			v, ok := obj[f.name]
			if !ok {
				if f.optional {
					continue
				}
				return fmt.Errorf("missing field %s", join(path, f.name))
			}
			if err := checkValue(v, f.typ, join(path, f.name)); err != nil {
				return err
			}
		}
	case reflect.Slice:
		elem := t.Elem()
		for elem.Kind() == reflect.Pointer {
			elem = elem.Elem()
		}
		if elem.Kind() != reflect.Struct {
			return nil
		}
		var arr []json.RawMessage
		if err := json.Unmarshal(data, &arr); err != nil {
			return fmt.Errorf("%s: expected array", orRoot(path))
		}
		for i, v := range arr {
			if err := checkValue(v, elem, fmt.Sprintf("%s[%d]", path, i)); err != nil {
				return err
			}
		}
	}
	return nil
}

func join(path, name string) string {
	if path == "" {
		return name
	}
	return path + "." + name
}

func orRoot(path string) string {
	if path == "" {
		return "payload"
	}
	return path
}
