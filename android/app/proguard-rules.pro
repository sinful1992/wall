# kotlinx.serialization: keep generated serializers of the API models
-keepattributes *Annotation*, InnerClasses
-keepclassmembers class home.wall.dashboard.** {
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class home.wall.dashboard.**$$serializer { *; }

# build identity
-keep class home.wall.dashboard.BuildMark { *; }
