package com.zhilian.aiquiz;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(BackupDocumentPlugin.class);
        super.onCreate(state);
    }
}
