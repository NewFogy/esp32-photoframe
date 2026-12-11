.PHONY: format format-check format-diff test test-host test-host-sanitize coverage-host lint-c tidy-c test-process-cli test-scripts help install-hooks

# Use clang-format-18 for consistency with CI
# On macOS: brew install llvm@18 && brew link llvm@18
# On Ubuntu: sudo apt-get install clang-format-18
CLANG_FORMAT := $(shell which clang-format-18 2>/dev/null || which /opt/homebrew/opt/llvm@18/bin/clang-format 2>/dev/null || echo clang-format)

# Find all C and H files in main/ and components/ directories
# Exclude build/, managed_components/, etc.
C_FILES := $(shell find main -type f \( -name "*.c" -o -name "*.cpp" -o -name "*.h" -o -name "*.hpp" \) 2>/dev/null) \
	   $(shell find components -type f \( -name "*.c" -o -name "*.cpp" -o -name "*.h" -o -name "*.hpp" \) 2>/dev/null) \
	   $(shell find host_tests -type f -not -path "host_tests/build*" \( -name "*.c" -o -name "*.cpp" -o -name "*.h" -o -name "*.hpp" \) 2>/dev/null)

# Find all Python files in main/ and scripts/
PY_FILES := $(shell find main -type f -name "*.py" 2>/dev/null) \
	    $(shell find scripts -type f -name "*.py" 2>/dev/null)

help:
	@echo "Available targets:"
	@echo "  format        - Format all C/H/Python and JS/Vue files"
	@echo "  format-check  - Check if files need formatting (non-zero exit if changes needed)"
	@echo "  format-diff   - Show what would change without modifying files"
	@echo "  test          - Host tests, image orientation tests and script tests (no ESP-IDF needed)"
	@echo "  test-host     - Build and run the firmware host tests (host_tests/, no ESP-IDF)"
	@echo "  test-host-sanitize - The host tests again under AddressSanitizer + UBSan, warnings as errors"
	@echo "  lint-c        - cppcheck over the firmware sources (needs cppcheck)"
	@echo "  tidy-c        - clang-tidy over the firmware sources that build on the host (needs LLVM 18)"
	@echo "  test-scripts  - Run the build script tests (scripts/test_*.py)"
	@echo "  coverage-host - Firmware host tests with clang source coverage (summary per file)"
	@echo "  test-process-cli - Run the process-cli test suite with coverage"
	@echo "  install-hooks - Enable the git pre-commit formatting hook (.githooks)"

install-hooks:
	@git config core.hooksPath .githooks
	@echo "Git hooks enabled (core.hooksPath = .githooks)."
	@echo "Commits now run 'make format-check' first."

format:
	@echo "Formatting C/H files..."
	@$(CLANG_FORMAT) -i $(C_FILES)
	@echo "Done! Formatted $(words $(C_FILES)) C/H files."
	@if [ -n "$(PY_FILES)" ]; then \
		echo "Formatting Python files with isort..."; \
		python3 -m isort $(PY_FILES); \
		echo "Formatting Python files with black..."; \
		python3 -m black $(PY_FILES); \
		echo "Done! Formatted $(words $(PY_FILES)) Python files."; \
	fi
	@cd webapp && npm run format
	@echo "Done! Formatted webapp files."
	@echo "Formatting process-cli JS files..."
	@cd process-cli && npm run format
	@echo "Done! Formatted process-cli files."

format-check:
	@echo "Checking C/H files formatting..."
	@$(CLANG_FORMAT) --dry-run --Werror $(C_FILES)
	@if [ -n "$(PY_FILES)" ]; then \
		echo "Checking Python files formatting..."; \
		python3 -m isort --check-only $(PY_FILES); \
		python3 -m black --check $(PY_FILES); \
	fi
	@echo "Checking webapp Vue files formatting..."
	@cd webapp && [ -d node_modules ] || npm ci
	@cd webapp && npm run format:check
	@echo "Checking process-cli JS files formatting..."
	@cd process-cli && [ -d node_modules ] || npm ci
	@cd process-cli && npm run format:check
	@echo "All files are properly formatted!"

format-diff:
	@echo "Showing formatting differences for C/H files..."
	@for file in $(C_FILES); do \
		echo "=== $$file ==="; \
		$(CLANG_FORMAT) "$$file" | diff -u "$$file" - || true; \
	done
	@if [ -n "$(PY_FILES)" ]; then \
		echo "Showing formatting differences for Python files..."; \
		for file in $(PY_FILES); do \
			echo "=== $$file ==="; \
			python3 -m black --diff "$$file" || true; \
		done; \
	fi

test:
	@echo "Building and running host-based unit tests..."
	@mkdir -p host_tests/build
	@cd host_tests/build && cmake .. && make -j8
	@echo ""
	@echo "Running firmware host tests..."
	@ctest --test-dir host_tests/build --output-on-failure -j8
	@echo ""
	@echo "Running image orientation tests..."
	@cd process-cli && ([ -d node_modules ] || npm ci --silent) && npm run test:orientation
	@echo ""
	@echo "Running build script tests..."
	@$(MAKE) --no-print-directory test-scripts
	@echo ""
	@echo "✓ All tests passed!"

# The build scripts: manifests, partitions, the board list
test-scripts:
	@cd scripts && python3 -m unittest discover -p 'test_*.py'

test-process-cli:
	@cd process-cli && [ -d node_modules ] || npm ci
	@cd process-cli && npm run test:coverage

test-host:
	@cmake -S host_tests -B host_tests/build
	@cmake --build host_tests/build -j8
	@ctest --test-dir host_tests/build --output-on-failure -j8

# The host tests built with AddressSanitizer and UndefinedBehaviorSanitizer and
# with warnings as errors: any finding aborts the test that hit it
test-host-sanitize:
	@cmake -S host_tests -B host_tests/build-sanitize -DHOST_SANITIZE=ON -DHOST_WERROR=ON
	@cmake --build host_tests/build-sanitize -j8
	@ctest --test-dir host_tests/build-sanitize --output-on-failure -j8

# cppcheck over the firmware sources. `asm(x)` is defined away: the embedded
# web page and splash images are declared with GNU asm labels it can't parse.
# Vendored code (components/pmic_driver_axp2101, components/epaper_src) is left
# out. Known false positives are in .cppcheck-suppressions, each with its reason.
CPPCHECK_SRC := main components/epaper/src components/memfs/src components/board_hal/src
lint-c:
	@cppcheck --enable=warning,performance,portability --std=c11 --quiet --inline-suppr \
		--error-exitcode=1 --suppressions-list=.cppcheck-suppressions '-Dasm(x)=' \
		-I main -I components/epaper/include -I components/memfs/include $(CPPCHECK_SRC)
	@echo "cppcheck: no findings"

# clang-tidy over the firmware sources that build in host_tests (the rest needs
# ESP-IDF headers). Findings from the clang static analyzer fail the run; the
# other checks in .clang-tidy are listed for review.
CLANG_TIDY := $(shell which clang-tidy-18 2>/dev/null || which /opt/homebrew/opt/llvm@18/bin/clang-tidy 2>/dev/null || echo clang-tidy)
TIDY_SDK := $(shell [ "$$(uname)" = Darwin ] && echo --extra-arg=-isysroot --extra-arg=$$(xcrun --show-sdk-path))
tidy-c:
	@cmake -S host_tests -B host_tests/build -DCMAKE_EXPORT_COMPILE_COMMANDS=ON > /dev/null
	@files=$$(python3 -c "import json,sys; print('\n'.join(sorted({e['file'] for e in json.load(open('host_tests/build/compile_commands.json')) if '/main/' in e['file'] or '/components/' in e['file']})))"); \
	$(CLANG_TIDY) -p host_tests/build --quiet --warnings-as-errors='clang-analyzer-*' $(TIDY_SDK) $$files

# Builds into host_tests/build/coverage with clang; set COVERAGE_HTML=<dir>
# for an HTML report as well
coverage-host:
	@host_tests/coverage.sh

# Web UI: unit tests with coverage, then the Playwright suite against the mock
# frame (needs `npx playwright install chromium` once). See webapp/e2e/README.md.
.PHONY: test-webapp
test-webapp:
	@cd webapp && ([ -d node_modules ] || npm ci) && npm run coverage && npm run test:e2e
