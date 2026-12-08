package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

type pluginConfig struct {
	APIEndpoint string `json:"api_endpoint"`
	APIKey      string `json:"api_key"`
}

type mediaIdentity struct {
	MediaType string `json:"media_type"`
	Namespace string `json:"namespace"`
	Value     string `json:"value"`
}

type searchRequest struct {
	Media          mediaIdentity `json:"media"`
	Title          string        `json:"title"`
	Year           *uint16       `json:"year,omitempty"`
	SeasonNumber   *uint32       `json:"season_number,omitempty"`
	EpisodeNumbers []uint32      `json:"episode_numbers,omitempty"`
	Keywords       []string      `json:"keywords,omitempty"`
	ImdbID         *string       `json:"imdb_id,omitempty"`
	ConfigJSON     string        `json:"config_json,omitempty"`
}

type resourceMetadata struct {
	Title       string            `json:"title"`
	Description string            `json:"description"`
	SizeBytes   *uint64           `json:"size_bytes,omitempty"`
	Resolution  *string           `json:"resolution,omitempty"`
	VideoCodec  *string           `json:"video_codec,omitempty"`
	Source      *string           `json:"source,omitempty"`
	Attributes  map[string]string `json:"attributes,omitempty"`
}

type resourceDelivery struct {
	Kind string `json:"kind"`
	URL  string `json:"url,omitempty"`
}

type resourceCandidate struct {
	SourceInstanceID string            `json:"source_instance_id"`
	ResourceID       string            `json:"resource_id"`
	Metadata         resourceMetadata  `json:"metadata"`
	Delivery         *resourceDelivery `json:"delivery,omitempty"`
}

type sourceFailure struct {
	Kind    string `json:"kind"`
	Message string `json:"message"`
}

type sourceInstanceResult struct {
	SourceInstanceID string              `json:"source_instance_id"`
	Candidates       []resourceCandidate `json:"candidates"`
	Error            *sourceFailure      `json:"error,omitempty"`
}

type searchReply struct {
	Results []sourceInstanceResult `json:"results"`
}

func fail(msg string, code int) {
	fmt.Fprintln(os.Stderr, msg)
	os.Exit(code)
}

func parseConfig(reqCfg string) pluginConfig {
	raw := strings.TrimSpace(os.Getenv("KINO_PLUGIN_CONFIG_JSON"))
	if raw == "" {
		raw = strings.TrimSpace(reqCfg)
	}
	var cfg pluginConfig
	if raw != "" {
		if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
			fail(fmt.Sprintf("配置 JSON 解析失败: %v", err), 1)
		}
	}
	return cfg
}

func queryUpstream(cfg pluginConfig, req searchRequest) ([]resourceCandidate, error) {
	u, err := url.Parse(cfg.APIEndpoint)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, fmt.Errorf("api_endpoint 必须是有效的 http/https 地址")
	}
	q := u.Query()
	q.Set("q", req.Title)
	if req.Year != nil {
		q.Set("year", fmt.Sprintf("%d", *req.Year))
	}
	u.RawQuery = q.Encode()

	httpReq, err := http.NewRequest(http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("Accept", "application/json")
	if strings.TrimSpace(cfg.APIKey) != "" {
		httpReq.Header.Set("Authorization", "Bearer "+strings.TrimSpace(cfg.APIKey))
	}

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("上游搜索请求失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("上游搜索返回状态码 HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	var items []resourceCandidate
	if err := json.Unmarshal(body, &items); err != nil {
		return nil, fmt.Errorf("上游响应 JSON 解析失败: %w", err)
	}
	return items, nil
}

func buildDemoCandidates(sourceID string, req searchRequest) []resourceCandidate {
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = "Demo Movie"
	}
	size := uint64(4_294_967_296)
	res := "2160p"
	codec := "HEVC"
	src := "WEB-DL"
	return []resourceCandidate{
		{
			SourceInstanceID: sourceID,
			ResourceID:       "demo-001",
			Metadata: resourceMetadata{
				Title:       fmt.Sprintf("%s.2160p.WEB-DL.H265-DEMO", strings.ReplaceAll(title, " ", ".")),
				Description: "由 example-go-search 返回的本地演示候选条目（配置 api_endpoint 后可接入真实接口）",
				SizeBytes:   &size,
				Resolution:  &res,
				VideoCodec:  &codec,
				Source:      &src,
				Attributes: map[string]string{
					"media_type": req.Media.MediaType,
					"provider":   "example-go-search",
				},
			},
			Delivery: &resourceDelivery{
				Kind: "cloud_offline",
				URL:  "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
			},
		},
	}
}

func main() {
	action := os.Getenv("KINO_PLUGIN_ACTION")
	if action == "" {
		action = "resource.search"
	}
	if action != "resource.search" {
		fail(fmt.Sprintf("不支持的动作: %s（期望 resource.search）", action), 2)
	}

	rawIn, err := io.ReadAll(io.LimitReader(os.Stdin, 2<<20))
	if err != nil {
		fail(fmt.Sprintf("读取 stdin 失败: %v", err), 1)
	}
	var req searchRequest
	if len(strings.TrimSpace(string(rawIn))) > 0 {
		if err := json.Unmarshal(rawIn, &req); err != nil {
			fail(fmt.Sprintf("stdin JSON 解析失败: %v", err), 1)
		}
	}

	sourceID := os.Getenv("KINO_PLUGIN_ID")
	if sourceID == "" {
		sourceID = "example-go-search"
	}
	cfg := parseConfig(req.ConfigJSON)

	var result sourceInstanceResult
	result.SourceInstanceID = sourceID
	if strings.TrimSpace(cfg.APIEndpoint) == "" {
		result.Candidates = buildDemoCandidates(sourceID, req)
	} else {
		candidates, err := queryUpstream(cfg, req)
		if err != nil {
			result.Candidates = []resourceCandidate{}
			result.Error = &sourceFailure{
				Kind:    "unavailable",
				Message: err.Error(),
			}
		} else {
			result.Candidates = candidates
		}
	}

	reply := searchReply{Results: []sourceInstanceResult{result}}
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(reply); err != nil {
		fail(fmt.Sprintf("输出 JSON 编码失败: %v", err), 1)
	}
}
