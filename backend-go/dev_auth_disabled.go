//go:build !devpreview

package main

import "net/http"

func (a *app) initializeDevAccount() error                                      { return nil }
func (a *app) autoAuthenticateDev(w http.ResponseWriter, r *http.Request) error { return nil }

func (a *app) devRequestForbidden(r *http.Request) bool { return false }
