// Example surfaces selected with props { example: "showcase" | "quick" | "form" | "dashboard" }.
// herdr-app check renders each example to exercise the entire renderer.
// Author: Jota Furtado. MIT license.
export const showcase = {
  "surfaceId": "showcase",
  "createdAt": 1,
  "title": "Configure Staging Deployment",
  "agent": "Claude Code",
  "source": "cli",
  "messages": [
    {
      "version": "1.0",
      "createSurface": {
        "surfaceId": "showcase",
        "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        "components": [
          {
            "id": "root",
            "component": "Column",
            "children": [
              "intro",
              "env",
              "branch",
              "notes",
              "opts",
              "replicas",
              "when",
              "tabs",
              "div",
              "actions"
            ]
          },
          {
            "id": "intro",
            "component": "Text",
            "text": "I need **three decisions** before I deploy. I’ll handle the rest."
          },
          {
            "id": "env",
            "component": "ChoicePicker",
            "label": "Environment",
            "displayStyle": "chips",
            "options": [
              {
                "label": "Staging",
                "value": "staging"
              },
              {
                "label": "Production",
                "value": "prod"
              },
              {
                "label": "Preview",
                "value": "preview"
              }
            ],
            "value": {
              "@path": "/form/env"
            }
          },
          {
            "id": "branch",
            "component": "TextField",
            "label": "Branch",
            "placeholder": "feature/...",
            "value": {
              "@path": "/form/branch"
            },
            "@checks": [
              {
                "condition": {
                  "@call": "required",
                  "args": {
                    "value": {
                      "@path": "/form/branch"
                    }
                  }
                },
                "message": "Enter a branch name."
              }
            ]
          },
          {
            "id": "notes",
            "component": "TextField",
            "label": "Notes",
            "variant": "longText",
            "placeholder": "Optional",
            "value": {
              "@path": "/form/notes"
            }
          },
          {
            "id": "opts",
            "component": "ChoicePicker",
            "label": "Steps",
            "variant": "multipleSelection",
            "options": [
              {
                "label": "Run Migrations",
                "value": "migrate"
              },
              {
                "label": "Clear Cache",
                "value": "cache"
              },
              {
                "label": "Notify in Slack",
                "value": "slack"
              }
            ],
            "value": {
              "@path": "/form/steps"
            }
          },
          {
            "id": "replicas",
            "component": "Slider",
            "label": "Replicas",
            "min": 1,
            "max": 8,
            "steps": 7,
            "value": {
              "@path": "/form/replicas"
            }
          },
          {
            "id": "when",
            "component": "DateTimeInput",
            "label": "Deployment Window",
            "enableDate": true,
            "enableTime": true,
            "value": {
              "@path": "/form/when"
            }
          },
          {
            "id": "tabs",
            "component": "Tabs",
            "tabs": [
              {
                "title": "Summary",
                "child": "summary"
              },
              {
                "title": "Files",
                "child": "files"
              }
            ]
          },
          {
            "id": "summary",
            "component": "Text",
            "variant": "caption",
            "text": {
              "@call": "formatString",
              "args": {
                "value": "Deploy ${/form/branch} to ${/form/env} with ${/form/replicas} replica(s)."
              }
            }
          },
          {
            "id": "files",
            "component": "List",
            "children": {
              "componentId": "fileRow",
              "path": "/files"
            }
          },
          {
            "id": "fileRow",
            "component": "Row",
            "children": [
              "fileIcon",
              "fileName"
            ]
          },
          {
            "id": "fileIcon",
            "component": "Icon",
            "name": "folder"
          },
          {
            "id": "fileName",
            "component": "Text",
            "text": {
              "@path": "name"
            }
          },
          {
            "id": "div",
            "component": "Divider"
          },
          {
            "id": "actions",
            "component": "Row",
            "justify": "end",
            "children": [
              "cancel",
              "confirm"
            ]
          },
          {
            "id": "cancelText",
            "component": "Text",
            "text": "Cancel"
          },
          {
            "id": "cancel",
            "component": "Button",
            "child": "cancelText",
            "action": {
              "event": {
                "name": "cancel"
              }
            }
          },
          {
            "id": "confirmText",
            "component": "Text",
            "text": "Confirm Deployment"
          },
          {
            "id": "confirm",
            "component": "Button",
            "variant": "primary",
            "child": "confirmText",
            "action": {
              "event": {
                "name": "confirm",
                "context": {
                  "env": {
                    "@path": "/form/env"
                  },
                  "branch": {
                    "@path": "/form/branch"
                  },
                  "steps": {
                    "@path": "/form/steps"
                  },
                  "replicas": {
                    "@path": "/form/replicas"
                  }
                }
              }
            }
          }
        ],
        "dataModel": {
          "form": {
            "env": [
              "staging"
            ],
            "branch": "",
            "notes": "",
            "steps": [
              "migrate"
            ],
            "replicas": 2,
            "when": ""
          },
          "files": [
            {
              "name": "app/Http/Kernel.php"
            },
            {
              "name": "config/queue.php"
            }
          ]
        }
      }
    }
  ]
};

// AskUserQuestion with one single-choice question, shown as option cards.
export const quick = {
  "surfaceId": "ask-quick",
  "createdAt": 1,
  "title": "Database",
  "agent": "Claude Code",
  "source": "hook",
  "messages": [
    {
      "version": "1.0",
      "createSurface": {
        "surfaceId": "ask-quick",
        "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        "components": [
          {
            "id": "q0-header",
            "component": "Text",
            "text": "DATABASE",
            "variant": "caption"
          },
          {
            "id": "q0-text",
            "component": "Text",
            "text": "Which database should the service use?"
          },
          {
            "id": "q0-o0-label",
            "component": "Text",
            "text": "MySQL"
          },
          {
            "id": "q0-o0-desc",
            "component": "Text",
            "text": "Already running in staging",
            "variant": "caption"
          },
          {
            "id": "q0-o0-col",
            "component": "Column",
            "children": [
              "q0-o0-label",
              "q0-o0-desc"
            ]
          },
          {
            "id": "q0-o0",
            "component": "Button",
            "child": "q0-o0-col",
            "action": {
              "event": {
                "name": "choose",
                "context": {
                  "question": 0,
                  "label": "MySQL"
                }
              }
            }
          },
          {
            "id": "q0-o1-label",
            "component": "Text",
            "text": "PostgreSQL"
          },
          {
            "id": "q0-o1-desc",
            "component": "Text",
            "text": "Better support for JSON and search",
            "variant": "caption"
          },
          {
            "id": "q0-o1-col",
            "component": "Column",
            "children": [
              "q0-o1-label",
              "q0-o1-desc"
            ]
          },
          {
            "id": "q0-o1",
            "component": "Button",
            "child": "q0-o1-col",
            "action": {
              "event": {
                "name": "choose",
                "context": {
                  "question": 0,
                  "label": "PostgreSQL"
                }
              }
            }
          },
          {
            "id": "q0-other",
            "component": "TextField",
            "label": "Other Answer",
            "placeholder": "Or write it in your own words",
            "variant": "longText",
            "value": {
              "@path": "/answers/0/other"
            }
          },
          {
            "id": "q0",
            "component": "Column",
            "children": [
              "q0-header",
              "q0-text",
              "q0-o0",
              "q0-o1",
              "q0-other"
            ]
          },
          {
            "id": "submit-label",
            "component": "Text",
            "text": "Send Answer"
          },
          {
            "id": "submit",
            "component": "Button",
            "variant": "primary",
            "child": "submit-label",
            "action": {
              "event": {
                "name": "submit",
                "context": {
                  "answers": {
                    "@path": "/answers"
                  }
                }
              }
            },
            "@checks": [
              {
                "condition": {
                  "@call": "required",
                  "args": {
                    "value": {
                      "@path": "/answers/0/other"
                    }
                  }
                },
                "message": "Enter your answer."
              }
            ]
          },
          {
            "id": "actions",
            "component": "Row",
            "justify": "end",
            "children": [
              "submit"
            ]
          },
          {
            "id": "root",
            "component": "Column",
            "children": [
              "q0",
              "actions"
            ]
          }
        ],
        "dataModel": {
          "answers": [
            {
              "selected": /** @type {string[]} */ ([]),
              "other": ""
            }
          ]
        }
      }
    }
  ]
};

// AskUserQuestion with two questions, including a multiple-choice question, shown as a form.
export const form = {
  "surfaceId": "ask-form",
  "createdAt": 1,
  "title": "2 Questions",
  "agent": "Claude Code",
  "source": "hook",
  "messages": [
    {
      "version": "1.0",
      "createSurface": {
        "surfaceId": "ask-form",
        "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        "components": [
          {
            "id": "q0-header",
            "component": "Text",
            "text": "STEPS",
            "variant": "caption"
          },
          {
            "id": "q0-text",
            "component": "Text",
            "text": "Which steps should run during deployment?"
          },
          {
            "id": "q0-choice",
            "component": "ChoicePicker",
            "variant": "multipleSelection",
            "displayStyle": "checkbox",
            "options": [
              {
                "label": "Migrations\nphp artisan migrate --force",
                "value": "Migrations"
              },
              {
                "label": "Clear Cache",
                "value": "Clear Cache"
              },
              {
                "label": "Notify in Slack",
                "value": "Notify in Slack"
              }
            ],
            "value": {
              "@path": "/answers/0/selected"
            },
            "@checks": [
              {
                "condition": {
                  "@call": "or",
                  "args": {
                    "values": [
                      {
                        "@call": "required",
                        "args": {
                          "value": {
                            "@path": "/answers/0/selected"
                          }
                        }
                      },
                      {
                        "@call": "required",
                        "args": {
                          "value": {
                            "@path": "/answers/0/other"
                          }
                        }
                      }
                    ]
                  }
                },
                "message": "Choose an option or enter another answer."
              }
            ]
          },
          {
            "id": "q0-other",
            "component": "TextField",
            "label": "Other Answer",
            "placeholder": "Optional: write it in your own words",
            "variant": "longText",
            "value": {
              "@path": "/answers/0/other"
            }
          },
          {
            "id": "q0",
            "component": "Column",
            "children": [
              "q0-header",
              "q0-text",
              "q0-choice",
              "q0-other"
            ]
          },
          {
            "id": "q1-header",
            "component": "Text",
            "text": "ENVIRONMENT",
            "variant": "caption"
          },
          {
            "id": "q1-text",
            "component": "Text",
            "text": "Which environment should I deploy to?"
          },
          {
            "id": "q1-choice",
            "component": "ChoicePicker",
            "variant": "mutuallyExclusive",
            "displayStyle": "checkbox",
            "options": [
              {
                "label": "Staging",
                "value": "Staging"
              },
              {
                "label": "Production\nRequires a maintenance window",
                "value": "Production"
              }
            ],
            "value": {
              "@path": "/answers/1/selected"
            },
            "@checks": [
              {
                "condition": {
                  "@call": "or",
                  "args": {
                    "values": [
                      {
                        "@call": "required",
                        "args": {
                          "value": {
                            "@path": "/answers/1/selected"
                          }
                        }
                      },
                      {
                        "@call": "required",
                        "args": {
                          "value": {
                            "@path": "/answers/1/other"
                          }
                        }
                      }
                    ]
                  }
                },
                "message": "Choose an option or enter another answer."
              }
            ]
          },
          {
            "id": "q1-other",
            "component": "TextField",
            "label": "Other Answer",
            "placeholder": "Optional: write it in your own words",
            "variant": "longText",
            "value": {
              "@path": "/answers/1/other"
            }
          },
          {
            "id": "q1",
            "component": "Column",
            "children": [
              "q1-header",
              "q1-text",
              "q1-choice",
              "q1-other"
            ]
          },
          {
            "id": "q1-divider",
            "component": "Divider"
          },
          {
            "id": "submit-label",
            "component": "Text",
            "text": "Send Answers"
          },
          {
            "id": "submit",
            "component": "Button",
            "variant": "primary",
            "child": "submit-label",
            "action": {
              "event": {
                "name": "submit",
                "context": {
                  "answers": {
                    "@path": "/answers"
                  }
                }
              }
            }
          },
          {
            "id": "actions",
            "component": "Row",
            "justify": "end",
            "children": [
              "submit"
            ]
          },
          {
            "id": "root",
            "component": "Column",
            "children": [
              "q0",
              "q1-divider",
              "q1",
              "actions"
            ]
          }
        ],
        "dataModel": {
          "answers": [
            {
              "selected": /** @type {string[]} */ ([]),
              "other": ""
            },
            {
              "selected": /** @type {string[]} */ ([]),
              "other": ""
            }
          ]
        }
      }
    }
  ]
};

export const dashboard = {
  "surfaceId": "dashboard",
  "createdAt": 1,
  "title": "Staging Deployment",
  "agent": "Claude Code",
  "source": "cli",
  "kind": "info",
  "messages": [
    {
      "version": "1.0",
      "createSurface": {
        "surfaceId": "dashboard",
        "catalogId": "urn:herdr-huddle:catalog:herdr:v1",
        "components": [
          {
            "id": "root",
            "component": "Column",
            "children": [
              "metrics",
              "table",
              "chartTitle",
              "chart",
              "stepsTitle",
              "steps",
              "seqTitle",
              "seq",
              "flowTitle",
              "flow",
              "pieTitle",
              "pie",
              "lineTitle",
              "line",
              "code"
            ]
          },
          {
            "id": "metrics",
            "component": "Row",
            "children": [
              "m1",
              "m2",
              "m3"
            ]
          },
          {
            "id": "m1",
            "component": "Metric",
            "label": "Services",
            "value": 6
          },
          {
            "id": "m2",
            "component": "Metric",
            "label": "Failed",
            "value": 1,
            "tone": "blocked"
          },
          {
            "id": "m3",
            "component": "Metric",
            "label": "Total Time",
            "value": 182,
            "unit": "s",
            "delta": "-12%"
          },
          {
            "id": "table",
            "component": "Table",
            "columns": [
              {
                "key": "name",
                "label": "Service"
              },
              {
                "key": "version",
                "label": "Version",
                "kind": "code"
              },
              {
                "key": "status",
                "label": "Status",
                "kind": "badge"
              },
              {
                "key": "time",
                "label": "Duration",
                "kind": "number"
              }
            ],
            "rows": {
              "@path": "/services"
            },
            "tones": {
              "ok": "done",
              "failed": "blocked",
              "running": "working"
            },
            "caption": "Staging deployment on Nov 22 at 12:40."
          },
          {
            "id": "chartTitle",
            "component": "Text",
            "text": "**Duration by Service (s)**"
          },
          {
            "id": "chart",
            "component": "Chart",
            "variant": "bar",
            "unit": "s",
            "data": {
              "@path": "/times"
            }
          },
          {
            "id": "stepsTitle",
            "component": "Text",
            "text": "**Deployment Steps**"
          },
          {
            "id": "steps",
            "component": "Steps",
            "steps": [
              {
                "label": "Build",
                "status": "done",
                "detail": "4 images built in 58 s"
              },
              {
                "label": "Migrations",
                "status": "done"
              },
              {
                "label": "Deploy",
                "status": "failed",
                "detail": "Billing failed its health check."
              },
              {
                "label": "Smoke tests",
                "status": "pending"
              }
            ]
          },
          {
            "id": "seqTitle",
            "component": "Text",
            "text": "**OAuth Sign-In**"
          },
          {
            "id": "seq",
            "component": "Diagram",
            "variant": "sequence",
            "participants": [
              {
                "id": "b",
                "label": "Browser"
              },
              {
                "id": "a",
                "label": "App"
              },
              {
                "id": "p",
                "label": "Provider"
              }
            ],
            "messages": [
              {
                "from": "b",
                "to": "a",
                "label": "Sign In"
              },
              {
                "from": "a",
                "to": "b",
                "label": "Redirect",
                "dashed": true
              },
              {
                "from": "b",
                "to": "p",
                "label": "Sign in and grant access"
              },
              {
                "from": "p",
                "to": "b",
                "label": "Callback with authorization code",
                "dashed": true
              },
              {
                "from": "b",
                "to": "a",
                "label": "GET /callback"
              },
              {
                "from": "a",
                "to": "p",
                "label": "Exchange code for token"
              },
              {
                "from": "a",
                "to": "b",
                "label": "Session created",
                "dashed": true
              }
            ]
          },
          {
            "id": "flowTitle",
            "component": "Text",
            "text": "**Order Workflow**"
          },
          {
            "id": "flow",
            "component": "Diagram",
            "variant": "flow",
            "nodes": [
              {
                "id": "s",
                "label": "Order",
                "kind": "start"
              },
              {
                "id": "v",
                "label": "Check Inventory"
              },
              {
                "id": "d",
                "label": "In stock?",
                "kind": "decision"
              },
              {
                "id": "c",
                "label": "Charge Payment"
              },
              {
                "id": "r",
                "label": "Reserve from Supplier"
              },
              {
                "id": "e",
                "label": "Ship Order",
                "kind": "end",
                "tone": "done"
              }
            ],
            "edges": [
              {
                "from": "s",
                "to": "v"
              },
              {
                "from": "v",
                "to": "d"
              },
              {
                "from": "d",
                "to": "c",
                "label": "Yes"
              },
              {
                "from": "d",
                "to": "r",
                "label": "No"
              },
              {
                "from": "c",
                "to": "e"
              },
              {
                "from": "r",
                "to": "e"
              }
            ]
          },
          {
            "id": "pieTitle",
            "component": "Text",
            "text": "**CPU Usage**"
          },
          {
            "id": "pie",
            "component": "Chart",
            "variant": "pie",
            "unit": "%",
            "data": [
              {
                "label": "api",
                "value": 42
              },
              {
                "label": "worker",
                "value": 31
              },
              {
                "label": "web",
                "value": 18
              },
              {
                "label": "Other",
                "value": 9
              }
            ]
          },
          {
            "id": "lineTitle",
            "component": "Text",
            "text": "**p95 Latency (ms)**"
          },
          {
            "id": "line",
            "component": "Chart",
            "variant": "line",
            "unit": "ms",
            "labels": [
              "10h",
              "11h",
              "12h",
              "13h",
              "14h",
              "15h"
            ],
            "series": [
              {
                "name": "api",
                "values": [
                  120,
                  135,
                  180,
                  150,
                  140,
                  130
                ]
              },
              {
                "name": "web",
                "values": [
                  80,
                  90,
                  95,
                  110,
                  85,
                  82
                ]
              }
            ]
          },
          {
            "id": "code",
            "component": "Code",
            "language": "bash",
            "title": "Redeploy Billing",
            "code": "kubectl rollout restart deploy/billing -n staging"
          }
        ],
        "dataModel": {
          "services": [
            {
              "name": "api",
              "version": "2.14.0",
              "status": "ok",
              "time": 41
            },
            {
              "name": "web",
              "version": "2.14.0",
              "status": "ok",
              "time": 35
            },
            {
              "name": "worker",
              "version": "2.14.0",
              "status": "ok",
              "time": 28
            },
            {
              "name": "billing",
              "version": "1.9.3",
              "status": "failed",
              "time": 52
            },
            {
              "name": "auth",
              "version": "3.2.1",
              "status": "ok",
              "time": 14
            },
            {
              "name": "notify",
              "version": "1.1.0",
              "status": "running",
              "time": 12
            }
          ],
          "times": [
            {
              "label": "api",
              "value": 41
            },
            {
              "label": "web",
              "value": 35
            },
            {
              "label": "worker",
              "value": 28
            },
            {
              "label": "billing",
              "value": 52
            },
            {
              "label": "auth",
              "value": 14
            },
            {
              "label": "notify",
              "value": 12
            }
          ]
        }
      }
    }
  ]
};

export const EXAMPLES = { showcase, quick, form, dashboard };

