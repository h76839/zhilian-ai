package com.zhilian.aiquiz;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "BackupDocument")
public class BackupDocumentPlugin extends Plugin {
    // 不将含配图或密钥的备份写入 Activity 保存状态或临时目录。
    private volatile String pending;

    @PluginMethod
    public void save(PluginCall call) {
        String json = call.getString("json");
        call.getData().remove("json");
        if (json == null || pending != null) {
            call.reject("无法开始保存，请等待上一份备份完成。");
            return;
        }
        pending = json;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        try {
            startActivityForResult(call, intent, "onDocument");
        } catch (RuntimeException e) {
            pending = null;
            call.reject("无法打开系统文件选择器。");
        }
    }

    @ActivityCallback
    private void onDocument(PluginCall call, ActivityResult result) {
        String json = pending;
        pending = null;
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null || json == null) {
            call.reject("保存已取消或中断，请重新导出。");
            return;
        }
        getBridge().execute(() -> {
            try {
                OutputStream stream = getContext().getContentResolver().openOutputStream(uri, "wt");
                if (stream == null) throw new IOException();
                try (OutputStreamWriter writer = new OutputStreamWriter(stream, StandardCharsets.UTF_8)) {
                    writer.write(json);
                }
                call.resolve();
            } catch (IOException | RuntimeException e) {
                call.reject("无法写入备份，请检查保存位置和剩余空间。");
            }
        });
    }
}
